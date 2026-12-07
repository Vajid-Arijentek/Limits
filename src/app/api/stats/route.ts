import { NextRequest, NextResponse } from "next/server";
import Database from "better-sqlite3";
import { readdirSync, readFileSync, statSync, existsSync } from "fs";
import { join } from "path";
import { homedir } from "os";
import {
  loadAntigravityStats,
  type AntigravityHermesDispatch,
  type AntigravityHermesLink,
} from "@/lib/antigravity";
import type { AnalyticsBucket, AnalyticsTotals, ModelUsage, OrchestratorSession, SubagentSession } from "@/lib/fleet";

const HOME = join(homedir(), ".hermes");
const DB = join(HOME, "state.db");
const LIVE = join(HOME, "cache", "delegation", "live");
const SERIES_FILE = join(HOME, "cache", "scratch", "subagent-dashboard", "samples.jsonl");
const MAX_SAMPLES = 600;

interface LiveTask {
  index: number;
  status: string;
  model: string;
  goal: string;
  log_bytes: number;
  tail: string;
  session_id: string | null;
}

interface LiveDelegation {
  id: string;
  started?: string;
  completed?: string | null;
  running: boolean;
  model: string;
  provider: string;
  parent_session_id: string | null;
  task_count: number;
  tasks: LiveTask[];
}

interface SampleRecord {
  t: number;
  models: Record<string, { tok: number; calls: number }>;
  rate: Record<string, number>;
  rate_calls: Record<string, number>;
  rate_hermes: Record<string, number>;
  rate_calls_hermes: Record<string, number>;
  rate_agy: Record<string, number>;
  rate_calls_agy: Record<string, number>;
  session_rate: Record<string, number>;
  session_rate_calls: Record<string, number>;
}

let samples: SampleRecord[] = [];
let prevSnapshot: Record<string, { tok: number; calls: number }> | null = null;
let prevAgySnapshot: Record<string, { tok: number; calls: number }> | null = null;
let prevSessionSnapshot: Record<string, { tok: number; calls: number }> | null = null;

function formatLogTail(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("{")) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      const tool =
        (typeof obj.tool === "string" && obj.tool) ||
        (typeof obj.tool_name === "string" && obj.tool_name) ||
        (typeof obj.name === "string" && obj.name) ||
        "";
      const msg =
        (typeof obj.description === "string" && obj.description) ||
        (typeof obj.summary === "string" && obj.summary) ||
        (typeof obj.message === "string" && obj.message) ||
        (typeof obj.text === "string" && obj.text) ||
        (typeof obj.content === "string" && obj.content) ||
        (typeof obj.event === "string" && obj.event) ||
        "";
      if (tool && msg) return `${tool}: ${msg}`.slice(0, 160);
      if (tool) return `Running ${tool}`.slice(0, 160);
      if (msg) return msg.slice(0, 160);
    } catch {}
  }
  return trimmed.slice(0, 160);
}

function summarizeToolCalls(raw: unknown): string {
  if (!raw) return "";
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (Array.isArray(parsed) && parsed.length > 0) {
      const last = parsed[parsed.length - 1] as Record<string, unknown>;
      const fn = (last.function as Record<string, unknown> | undefined) || last;
      const name = typeof fn?.name === "string" ? fn.name : typeof last?.tool === "string" ? last.tool : "";
      const args = typeof fn?.arguments === "string" ? fn.arguments : "";
      if (name) {
        if (args) {
          try {
            const argObj = JSON.parse(args) as Record<string, unknown>;
            const hint =
              (typeof argObj.command === "string" && argObj.command) ||
              (typeof argObj.path === "string" && argObj.path) ||
              (typeof argObj.query === "string" && argObj.query) ||
              (typeof argObj.pattern === "string" && argObj.pattern) ||
              "";
            if (hint) return `${name}: ${hint}`.slice(0, 140);
          } catch {}
        }
        return `Calling ${name}`;
      }
    }
  } catch {}
  return "";
}

const BOILERPLATE_MSG_RE = /^Your request was not processed\.\s*Send it again/i;

function enrichSubagentMessages(
  db: Database.Database,
  sessions: Array<Record<string, unknown>>
) {
  if (!sessions.length) return;
  try {
    const hasMessages = db
      .prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='messages'`)
      .get();
    if (!hasMessages) return;

    const cols = (db.prepare(`PRAGMA table_info(messages)`).all() as Array<{ name: string }>).map(
      (c) => c.name
    );
    const colSet = new Set(cols);
    if (!colSet.has("session_id")) return;

    const selectParts = [
      colSet.has("role") ? "role" : "NULL AS role",
      colSet.has("content") ? "content" : colSet.has("text") ? "text AS content" : "NULL AS content",
      colSet.has("tool_calls") ? "tool_calls" : "NULL AS tool_calls",
      colSet.has("tool_name") ? "tool_name" : "NULL AS tool_name",
    ].join(", ");

    const latestStmt = db.prepare(
      `SELECT ${selectParts} FROM messages WHERE session_id = ? ORDER BY rowid DESC LIMIT 12`
    );
    const firstUserStmt = colSet.has("role")
      ? db.prepare(
          `SELECT ${colSet.has("content") ? "content" : "NULL AS content"} FROM messages WHERE session_id = ? AND role = 'user' ORDER BY rowid ASC LIMIT 1`
        )
      : null;

    // Enrich running + top 120 recent subagents
    const targets = sessions.slice(0, 120);
    for (const s of targets) {
      const sid = typeof s.id === "string" ? s.id : "";
      if (!sid) continue;
      const rows = latestStmt.all(sid) as Array<{
        role?: string | null;
        content?: string | null;
        tool_calls?: string | null;
        tool_name?: string | null;
      }>;

      const stepsDesc: string[] = [];
      let fallbackBoilerplate = "";

      for (const r of rows) {
        const tc = summarizeToolCalls(r.tool_calls);
        if (tc) {
          stepsDesc.push(tc);
          continue;
        }
        if (r.tool_name) {
          const detail = typeof r.content === "string" ? r.content.replace(/\s+/g, " ").trim().slice(0, 90) : "";
          stepsDesc.push(detail ? `${r.tool_name}: ${detail}` : `Using ${r.tool_name}`);
          continue;
        }
        if (typeof r.content === "string" && r.content.trim()) {
          const clean = r.content.replace(/\s+/g, " ").trim();
          if (!clean || r.role === "system" || r.role === "user") continue;
          if (BOILERPLATE_MSG_RE.test(clean)) {
            if (!fallbackBoilerplate) fallbackBoilerplate = clean.slice(0, 140);
            continue;
          }
          stepsDesc.push((r.role === "tool" ? "Result: " : "") + clean.slice(0, 140));
        }
      }

      const workSteps = stepsDesc.slice(0, 5).reverse();
      if (workSteps.length > 0) {
        s.work_steps = workSteps;
        s.latest_action = workSteps[workSteps.length - 1];
      } else if (fallbackBoilerplate && !s.last_activity_description) {
        s.latest_action = fallbackBoilerplate;
      }

      if (firstUserStmt) {
        const u = firstUserStmt.get(sid) as { content?: string | null } | undefined;
        if (u && typeof u.content === "string" && u.content.trim()) {
          s.goal_preview = u.content.replace(/\s+/g, " ").trim().slice(0, 220);
        }
      }
    }
  } catch {}
}

function liveDelegations(): LiveDelegation[] {
  const out: LiveDelegation[] = [];
  if (!existsSync(LIVE)) return out;
  for (const name of readdirSync(LIVE).sort()) {
    const mp = join(LIVE, name, "manifest.json");
    if (!existsSync(mp)) continue;
    try {
      const m = JSON.parse(readFileSync(mp, "utf-8"));
      const tasks: LiveTask[] = [];
      for (const t of m.tasks || []) {
        const log = t.log || "";
        let size = 0, tail = "";
        if (log && existsSync(/* turbopackIgnore: true */ log)) {
          try {
            size = statSync(/* turbopackIgnore: true */ log).size;
            const fd = readFileSync(/* turbopackIgnore: true */ log, "utf-8");
            const lines = fd.split("\n").filter((l: string) => l.trim());
            if (lines.length) tail = formatLogTail(lines[lines.length - 1]);
          } catch {}
        }
        tasks.push({
          index: t.index,
          status: t.status || "unknown",
          model: t.model || m.model || "",
          goal: (t.goal || "").slice(0, 160),
          log_bytes: size,
          tail,
          session_id: t.session_id || t.subagent_session_id || null,
        });
      }
      out.push({
        id: m.delegation_id || name,
        started: m.started,
        completed: m.completed,
        running: m.completed == null,
        model: m.model || "",
        provider: m.provider || "",
        parent_session_id: m.parent_session_id || m.session_id || null,
        task_count: m.task_count || tasks.length,
        tasks,
      });
    } catch {}
  }
  return out;
}

function dbStats(linkedSessionIds: string[] = []) {
  const stats: {
    sessions: unknown[];
    models: unknown[];
    parent_models: unknown[];
    orchestrators: unknown[];
    analytics: Record<string, unknown>;
  } = { sessions: [], models: [], parent_models: [], orchestrators: [], analytics: {} };
  if (!existsSync(DB)) return stats;
  const db = new Database(DB, { readonly: true });
  try {
    const subRows = db.prepare(`
      SELECT s.id, s.model, s.billing_provider, s.parent_session_id,
             s.started_at, s.ended_at, s.end_reason, s.tool_call_count,
             s.api_call_count, s.input_tokens, s.output_tokens,
             s.cache_read_tokens, s.reasoning_tokens, s.title,
             s.last_activity_at, s.last_activity_description
        FROM sessions s WHERE s.source='subagent'
       ORDER BY CASE WHEN s.ended_at IS NULL THEN 0 ELSE 1 END, s.started_at DESC LIMIT 500
    `).all() as Array<Record<string, unknown>>;
    enrichSubagentMessages(db, subRows);
    stats.sessions = subRows;

    stats.models = db.prepare(`
      SELECT u.model, u.billing_provider, COUNT(DISTINCT u.session_id) sessions,
             SUM(u.api_call_count) api_calls, SUM(u.input_tokens) input_tokens,
             SUM(u.output_tokens) output_tokens,
             SUM(u.cache_read_tokens) cache_read_tokens,
             SUM(u.reasoning_tokens) reasoning_tokens
        FROM session_model_usage u JOIN sessions s ON s.id = u.session_id
       WHERE s.source='subagent'
       GROUP BY u.model, u.billing_provider
       ORDER BY SUM(u.input_tokens + u.output_tokens) DESC
    `).all();

    stats.parent_models = db.prepare(`
      SELECT u.model, u.billing_provider, COUNT(DISTINCT u.session_id) sessions,
             SUM(u.api_call_count) api_calls,
             SUM(u.input_tokens) input_tokens,
             SUM(u.output_tokens) output_tokens,
             SUM(u.cache_read_tokens) cache_read_tokens,
             SUM(u.input_tokens + u.output_tokens) tokens
        FROM session_model_usage u JOIN sessions s ON s.id = u.session_id
       WHERE s.source != 'subagent'
       GROUP BY u.model, u.billing_provider
       ORDER BY SUM(u.input_tokens + u.output_tokens) DESC
    `).all();

    const orchRows = db.prepare(`
      SELECT s.id, s.model, s.billing_provider, s.source,
             s.input_tokens, s.output_tokens,
             s.cache_read_tokens, s.reasoning_tokens,
             s.input_tokens + s.output_tokens AS tokens,
             s.api_call_count, s.started_at, s.ended_at, s.end_reason,
             s.title, s.last_activity_description,
             s.message_count, s.tool_call_count,
             COALESCE(s.last_activity_at, s.started_at) AS last_activity,
             (SELECT COUNT(*) FROM sessions c
               WHERE c.parent_session_id = s.id AND c.source='subagent') AS children
        FROM sessions s
       WHERE s.source != 'subagent' AND s.hidden = 0 AND s.archived = 0
       ORDER BY CASE WHEN s.ended_at IS NULL THEN 0 ELSE 1 END,
                COALESCE(s.last_activity_at, s.started_at) DESC LIMIT 150
    `).all() as Array<Record<string, unknown>>;

    if (linkedSessionIds.length > 0) {
      const seenOrch = new Set(orchRows.map((r) => String(r.id || "")));
      const missingIds = linkedSessionIds.filter((sid) => sid && !seenOrch.has(sid));
      for (let i = 0; i < missingIds.length; i += 80) {
        const chunk = missingIds.slice(i, i + 80);
        const placeholders = chunk.map(() => "?").join(",");
        const extraRows = db
          .prepare(
            `SELECT s.id, s.model, s.billing_provider, s.source,
                    s.input_tokens, s.output_tokens,
                    s.cache_read_tokens, s.reasoning_tokens,
                    s.input_tokens + s.output_tokens AS tokens,
                    s.api_call_count, s.started_at, s.ended_at, s.end_reason,
                    s.title, s.last_activity_description,
                    s.message_count, s.tool_call_count,
                    COALESCE(s.last_activity_at, s.started_at) AS last_activity,
                    (SELECT COUNT(*) FROM sessions c
                      WHERE c.parent_session_id = s.id AND c.source='subagent') AS children
               FROM sessions s
              WHERE s.id IN (${placeholders}) AND s.source != 'subagent'`
          )
          .all(...chunk) as Array<Record<string, unknown>>;
        for (const r of extraRows) orchRows.push(r);
      }
    }

    const linkedSet = new Set(linkedSessionIds);
    const enrichTargets = orchRows.filter(
      (r) => linkedSet.has(String(r.id || "")) || r.ended_at == null
    );
    if (enrichTargets.length > 0) {
      enrichSubagentMessages(db, enrichTargets);
    }

    stats.orchestrators = orchRows;

    // Historical analytics - daily breakdown (last 30 days)
    stats.analytics.daily = db.prepare(`
      SELECT 
        date(s.started_at, 'unixepoch', 'localtime') as day,
        COUNT(DISTINCT s.id) as sessions,
        SUM(s.input_tokens) as input_tokens,
        SUM(s.output_tokens) as output_tokens,
        SUM(s.input_tokens + s.output_tokens) as total_tokens,
        SUM(s.api_call_count) as api_calls,
        SUM(s.tool_call_count) as tool_calls,
        COUNT(CASE WHEN s.end_reason != 'error' THEN 1 END) as successful,
        COUNT(CASE WHEN s.end_reason = 'error' THEN 1 END) as failed
      FROM sessions s
      WHERE s.started_at >= strftime('%s', 'now', '-30 days')
      GROUP BY date(s.started_at, 'unixepoch', 'localtime')
      ORDER BY day DESC
    `).all();

    // Weekly breakdown (last 12 weeks)
    stats.analytics.weekly = db.prepare(`
      SELECT 
        strftime('%Y-W%W', s.started_at, 'unixepoch', 'localtime') as week,
        COUNT(DISTINCT s.id) as sessions,
        SUM(s.input_tokens) as input_tokens,
        SUM(s.output_tokens) as output_tokens,
        SUM(s.input_tokens + s.output_tokens) as total_tokens,
        SUM(s.api_call_count) as api_calls,
        SUM(s.tool_call_count) as tool_calls,
        COUNT(CASE WHEN s.end_reason != 'error' THEN 1 END) as successful,
        COUNT(CASE WHEN s.end_reason = 'error' THEN 1 END) as failed
      FROM sessions s
      WHERE s.started_at >= strftime('%s', 'now', '-12 weeks')
      GROUP BY strftime('%Y-W%W', s.started_at, 'unixepoch', 'localtime')
      ORDER BY week DESC
    `).all();

    // Monthly breakdown (last 12 months)
    stats.analytics.monthly = db.prepare(`
      SELECT 
        strftime('%Y-%m', s.started_at, 'unixepoch', 'localtime') as month,
        COUNT(DISTINCT s.id) as sessions,
        SUM(s.input_tokens) as input_tokens,
        SUM(s.output_tokens) as output_tokens,
        SUM(s.input_tokens + s.output_tokens) as total_tokens,
        SUM(s.api_call_count) as api_calls,
        SUM(s.tool_call_count) as tool_calls,
        COUNT(CASE WHEN s.end_reason != 'error' THEN 1 END) as successful,
        COUNT(CASE WHEN s.end_reason = 'error' THEN 1 END) as failed
      FROM sessions s
      WHERE s.started_at >= strftime('%s', 'now', '-12 months')
      GROUP BY strftime('%Y-%m', s.started_at, 'unixepoch', 'localtime')
      ORDER BY month DESC
    `).all();

    // Yearly breakdown (all time)
    stats.analytics.yearly = db.prepare(`
      SELECT 
        strftime('%Y', s.started_at, 'unixepoch', 'localtime') as year,
        COUNT(DISTINCT s.id) as sessions,
        SUM(s.input_tokens) as input_tokens,
        SUM(s.output_tokens) as output_tokens,
        SUM(s.input_tokens + s.output_tokens) as total_tokens,
        SUM(s.api_call_count) as api_calls,
        SUM(s.tool_call_count) as tool_calls,
        COUNT(CASE WHEN s.end_reason != 'error' THEN 1 END) as successful,
        COUNT(CASE WHEN s.end_reason = 'error' THEN 1 END) as failed
      FROM sessions s
      GROUP BY strftime('%Y', s.started_at, 'unixepoch', 'localtime')
      ORDER BY year DESC
    `).all();

    // Per-model daily breakdown (last 30 days, top 5 models)
    stats.analytics.modelDaily = db.prepare(`
      WITH top_models AS (
        SELECT u.model
        FROM session_model_usage u JOIN sessions s ON s.id = u.session_id
        WHERE s.started_at >= strftime('%s', 'now', '-30 days')
        GROUP BY u.model
        ORDER BY SUM(u.input_tokens + u.output_tokens) DESC
        LIMIT 5
      )
      SELECT 
        date(s.started_at, 'unixepoch', 'localtime') as day,
        u.model,
        SUM(u.input_tokens) as input_tokens,
        SUM(u.output_tokens) as output_tokens,
        SUM(u.input_tokens + u.output_tokens) as total_tokens,
        SUM(u.api_call_count) as api_calls
      FROM session_model_usage u
      JOIN sessions s ON s.id = u.session_id
      WHERE s.started_at >= strftime('%s', 'now', '-30 days')
        AND u.model IN (SELECT model FROM top_models)
      GROUP BY date(s.started_at, 'unixepoch', 'localtime'), u.model
      ORDER BY day DESC, total_tokens DESC
    `).all();

    // Overall totals
    stats.analytics.totals = db.prepare(`
      SELECT 
        COUNT(DISTINCT s.id) as total_sessions,
        SUM(s.input_tokens) as total_input_tokens,
        SUM(s.output_tokens) as total_output_tokens,
        SUM(s.input_tokens + s.output_tokens) as total_tokens,
        SUM(s.api_call_count) as total_api_calls,
        SUM(s.tool_call_count) as total_tool_calls,
        AVG(s.input_tokens + s.output_tokens) as avg_tokens_per_session,
        MIN(s.started_at) as earliest_session,
        MAX(s.started_at) as latest_session
      FROM sessions s
    `).get();

  } finally {
    db.close();
  }
  return stats;
}

function usageSnapshot() {
  if (!existsSync(DB)) return {};
  const db = new Database(DB, { readonly: true });
  try {
    const rows = db.prepare(`
      SELECT model,
             COALESCE(SUM(input_tokens + output_tokens), 0) AS tok,
             COALESCE(SUM(api_call_count), 0) AS calls
        FROM session_model_usage
       GROUP BY model
    `).all() as Array<{ model: string; tok: number; calls: number }>;
    const out: Record<string, { tok: number; calls: number }> = {};
    for (const r of rows) out[r.model] = { tok: r.tok || 0, calls: r.calls || 0 };
    return out;
  } finally {
    db.close();
  }
}

function sessionUsageSnapshot() {
  if (!existsSync(DB)) return {};
  const db = new Database(DB, { readonly: true });
  try {
    const rows = db.prepare(`
      SELECT id,
             COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0) AS tok,
             COALESCE(api_call_count, 0) AS calls
        FROM sessions
       WHERE ended_at IS NULL
          OR started_at >= strftime('%s', 'now', '-2 hours')
    `).all() as Array<{ id: string; tok: number; calls: number }>;
    const out: Record<string, { tok: number; calls: number }> = {};
    for (const r of rows) out[r.id] = { tok: r.tok || 0, calls: r.calls || 0 };
    return out;
  } finally {
    db.close();
  }
}

function loadPrev() {
  try {
    if (!existsSync(SERIES_FILE)) return null;
    const lines = readFileSync(SERIES_FILE, "utf-8").split("\n").filter(Boolean);
    if (lines.length) return JSON.parse(lines[lines.length - 1]).models;
  } catch {}
  return null;
}

function computeDeltaMap(
  cur: Record<string, { tok: number; calls: number }>,
  prev: Record<string, { tok: number; calls: number }> | null
): { rate: Record<string, number>; calls: Record<string, number> } {
  const rate: Record<string, number> = {};
  const calls: Record<string, number> = {};
  if (prev !== null) {
    for (const k in cur) {
      const d = cur[k].tok - (prev[k]?.tok || 0);
      if (d > 0) rate[k] = d;
      const c = cur[k].calls - (prev[k]?.calls || 0);
      if (c > 0) calls[k] = c;
    }
  }
  return { rate, calls };
}

function mergeRateMaps(
  a: Record<string, number>,
  b: Record<string, number>
): Record<string, number> {
  const out: Record<string, number> = { ...a };
  for (const k in b) out[k] = (out[k] || 0) + b[k];
  return out;
}

function sample(
  agyModels: Record<string, { tok: number; calls: number }>,
  agySessions: Record<string, { tok: number; calls: number }>
) {
  if (!prevSnapshot) prevSnapshot = loadPrev();
  const curHermes = usageSnapshot();
  const curHermesSessions = sessionUsageSnapshot();
  const curAllSessions = { ...curHermesSessions, ...agySessions };

  const hermesDelta = computeDeltaMap(curHermes, prevSnapshot);
  const agyDelta = computeDeltaMap(agyModels, prevAgySnapshot);
  const sessDelta = computeDeltaMap(curAllSessions, prevSessionSnapshot);

  const rec: SampleRecord = {
    t: Math.round(Date.now() / 1000 * 10) / 10,
    models: curHermes,
    rate: mergeRateMaps(hermesDelta.rate, agyDelta.rate),
    rate_calls: mergeRateMaps(hermesDelta.calls, agyDelta.calls),
    rate_hermes: hermesDelta.rate,
    rate_calls_hermes: hermesDelta.calls,
    rate_agy: agyDelta.rate,
    rate_calls_agy: agyDelta.calls,
    session_rate: sessDelta.rate,
    session_rate_calls: sessDelta.calls,
  };
  samples.push(rec);
  if (samples.length > MAX_SAMPLES) samples = samples.slice(-MAX_SAMPLES);
  prevSnapshot = curHermes;
  prevAgySnapshot = agyModels;
  prevSessionSnapshot = curAllSessions;
  return rec;
}

function mergeAnalyticsBuckets(
  a: AnalyticsBucket[] = [],
  b: AnalyticsBucket[] = [],
  keyField: "day" | "week" | "month" | "year"
): AnalyticsBucket[] {
  const map = new Map<string, AnalyticsBucket>();
  for (const item of [...a, ...b]) {
    const key = String(item[keyField] || "");
    if (!key) continue;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, { ...item });
    } else {
      prev.sessions = (prev.sessions || 0) + (item.sessions || 0);
      prev.input_tokens = (prev.input_tokens || 0) + (item.input_tokens || 0);
      prev.output_tokens = (prev.output_tokens || 0) + (item.output_tokens || 0);
      prev.total_tokens = (prev.total_tokens || 0) + (item.total_tokens || 0);
      prev.api_calls = (prev.api_calls || 0) + (item.api_calls || 0);
      prev.tool_calls = (prev.tool_calls || 0) + (item.tool_calls || 0);
      prev.successful = (prev.successful || 0) + (item.successful || 0);
      prev.failed = (prev.failed || 0) + (item.failed || 0);
    }
  }
  return Array.from(map.values()).sort((x, y) =>
    String(y[keyField] || "").localeCompare(String(x[keyField] || ""))
  );
}

function mergeTotals(a?: AnalyticsTotals, b?: AnalyticsTotals): AnalyticsTotals {
  const totalSessions = (a?.total_sessions || 0) + (b?.total_sessions || 0);
  const totalTokens = (a?.total_tokens || 0) + (b?.total_tokens || 0);
  const earliestCandidates = [a?.earliest_session, b?.earliest_session].filter(
    (v): v is number => typeof v === "number" && v > 0
  );
  const latestCandidates = [a?.latest_session, b?.latest_session].filter(
    (v): v is number => typeof v === "number" && v > 0
  );
  return {
    total_sessions: totalSessions,
    total_input_tokens: (a?.total_input_tokens || 0) + (b?.total_input_tokens || 0),
    total_output_tokens: (a?.total_output_tokens || 0) + (b?.total_output_tokens || 0),
    total_tokens: totalTokens,
    total_api_calls: (a?.total_api_calls || 0) + (b?.total_api_calls || 0),
    total_tool_calls: (a?.total_tool_calls || 0) + (b?.total_tool_calls || 0),
    avg_tokens_per_session: totalSessions ? totalTokens / totalSessions : 0,
    earliest_session: earliestCandidates.length ? Math.min(...earliestCandidates) : undefined,
    latest_session: latestCandidates.length ? Math.max(...latestCandidates) : undefined,
  };
}

/**
 * Score how well an active-dispatch prompt matches an orchestrator goal preview.
 * 2 = lowercased substring match (either direction), 1 = first-32-chars overlap,
 * 0 = no overlap (or either side empty).
 */
function promptGoalOverlap(
  prompt?: string | null,
  goal?: string | null
): number {
  const p = (prompt || "").trim().toLowerCase();
  const g = (goal || "").trim().toLowerCase();
  if (!p || !g) return 0;
  if (p.includes(g) || g.includes(p)) return 2;
  const pHead = p.slice(0, 32);
  const gHead = g.slice(0, 32);
  return p.includes(gHead) || g.includes(pHead) ? 1 : 0;
}

export async function GET(request: NextRequest) {
  const sourceParam = request.nextUrl.searchParams.get("source");
  const source: "all" | "hermes" | "antigravity" =
    sourceParam === "hermes" || sourceParam === "antigravity" ? sourceParam : "all";

  const agy = loadAntigravityStats();
  sample(agy.modelSnapshot, agy.sessionSnapshot);

  const hermesLinkById = new Map<string, AntigravityHermesLink>();
  for (const link of agy.hermesLinks) {
    hermesLinkById.set(link.sessionId, link);
  }

  const hermesStats = dbStats(Array.from(hermesLinkById.keys()));
  const live = liveDelegations();

  // Cross-link live delegation task tails/goals onto matching Hermes subagent sessions
  const taskBySessionId = new Map<string, LiveTask>();
  for (const d of live) {
    for (const t of d.tasks) {
      if (t.session_id) taskBySessionId.set(t.session_id, t);
    }
  }
  const hermesSessions = (hermesStats.sessions as Array<Record<string, unknown>>).map((s) => {
    const sid = typeof s.id === "string" ? s.id : "";
    const matched = sid ? taskBySessionId.get(sid) : undefined;
    return {
      ...s,
      platform: "hermes" as const,
      ...(matched?.tail ? { live_tail: matched.tail } : {}),
      ...(matched?.goal ? { live_goal: matched.goal } : {}),
    };
  }) as unknown as SubagentSession[];

  type EnrichedHermesOrch = OrchestratorSession & {
    work_steps?: string[];
    latest_action?: string | null;
    goal_preview?: string | null;
  };

  const hermesOrch = (hermesStats.orchestrators as Array<Record<string, unknown>>).map((o) => ({
    ...o,
    platform: "hermes" as const,
  })) as unknown as EnrichedHermesOrch[];

  // When viewing the unified fleet (`source === "all"`), nest Hermes runs launched from
  // Antigravity under their parent Antigravity (Gemini) orchestrator instead of showing them
  // as standalone top-level orchestrator chats.
  const promotedHermesSessions: SubagentSession[] = [];
  const promotedHermesIds = new Set<string>();
  const matchedActiveDispatches = new Set<string>();

  if (source === "all") {
    const nowSec = Date.now() / 1000;
    for (const o of hermesOrch) {
      let link = hermesLinkById.get(o.id);
      let activeMatchId: string | undefined;

      if (!link && o.ended_at == null) {
        const startSec = o.started_at || 0;
        let candidate: AntigravityHermesDispatch | undefined;
        let bestScore = -1;
        for (const d of agy.activeHermesDispatches) {
          if (matchedActiveDispatches.has(d.id)) continue;
          let score: number;
          if (d.sessionIds.includes(o.id)) {
            score = 1000; // direct session link always wins
          } else {
            // Running sessions typically start 45-60s after the parent's
            // PLANNER_RESPONSE timestamp, so accept [d.startedAt - 15,
            // d.startedAt + 120] instead of a symmetric +/-45s window.
            if (startSec < d.startedAt - 15 || startSec > d.startedAt + 120) continue;
            if (d.model && o.model) {
              const modelOk =
                o.model === d.model ||
                o.model.includes(d.model) ||
                d.model.includes(o.model);
              if (!modelOk) continue;
            }
            score = promptGoalOverlap(d.prompt, o.goal_preview);
          }
          if (score > bestScore) {
            bestScore = score;
            candidate = d;
          }
        }
        if (candidate) {
          activeMatchId = candidate.id;
          link = {
            sessionId: o.id,
            parentId: candidate.parentId,
            model: candidate.model,
            provider: candidate.provider,
            prompt: candidate.prompt,
            startedAt: candidate.startedAt,
            status: "running",
            liveTail: candidate.liveTail,
          };
        }
      } else if (
        !link &&
        o.ended_at != null &&
        (o.started_at || 0) >= nowSec - 600
      ) {
        // An unlinked recent-ended orchestrator session may also be linked to
        // an active dispatch — only if the dispatch prompt matches the goal
        // preview cleanly AND the start time is inside the same window.
        const startSec = o.started_at || 0;
        let candidate: AntigravityHermesDispatch | undefined;
        let bestScore = 0;
        for (const d of agy.activeHermesDispatches) {
          if (matchedActiveDispatches.has(d.id)) continue;
          if (startSec < d.startedAt - 15 || startSec > d.startedAt + 120) continue;
          const score = promptGoalOverlap(d.prompt, o.goal_preview);
          if (score < 1) continue; // require a clean prompt match
          if (score > bestScore) {
            bestScore = score;
            candidate = d;
          }
        }
        if (candidate) {
          activeMatchId = candidate.id;
          link = {
            sessionId: o.id,
            parentId: candidate.parentId,
            model: candidate.model,
            provider: candidate.provider,
            prompt: candidate.prompt,
            startedAt: candidate.startedAt,
            status: "running",
            liveTail: candidate.liveTail,
          };
        }
      } else if (link) {
        for (const d of agy.activeHermesDispatches) {
          if (d.sessionIds.includes(o.id)) matchedActiveDispatches.add(d.id);
        }
      }

      if (!link) continue;
      if (activeMatchId) matchedActiveDispatches.add(activeMatchId);
      promotedHermesIds.add(o.id);

      const liveTask = taskBySessionId.get(o.id);
      promotedHermesSessions.push({
        id: o.id,
        model: o.model,
        billing_provider: o.billing_provider,
        parent_session_id: link.parentId,
        started_at: o.started_at,
        ended_at: o.ended_at,
        end_reason:
          link.status === "error" || link.status === "cancelled"
            ? "error"
            : (o.end_reason ?? null),
        tool_call_count: o.tool_call_count,
        api_call_count: o.api_call_count,
        input_tokens: o.input_tokens,
        output_tokens: o.output_tokens,
        cache_read_tokens: o.cache_read_tokens,
        reasoning_tokens: o.reasoning_tokens,
        title: o.title || (link.prompt ? link.prompt.slice(0, 72) : o.model),
        last_activity_description: o.ended_at
          ? link.errorSummary || null
          : o.last_activity_description || link.liveTail || null,
        latest_action:
          link.errorSummary ||
          o.latest_action ||
          o.last_activity_description ||
          link.liveTail ||
          null,
        work_steps: o.work_steps,
        goal_preview: o.goal_preview || link.prompt || o.title || null,
        live_tail: liveTask?.tail || link.liveTail || null,
        live_goal: liveTask?.goal || link.prompt || null,
        platform: "hermes",
      });
    }

    for (const d of agy.activeHermesDispatches) {
      if (matchedActiveDispatches.has(d.id)) continue;
      if (d.sessionIds.some((sid) => promotedHermesIds.has(sid))) continue;
      const latestActivity = Math.max(d.startedAt, d.logMtimeSec || d.startedAt);
      if (nowSec - latestActivity > 120) continue;
      promotedHermesSessions.push({
        id: d.id,
        model: d.model || "hermes",
        billing_provider: d.provider || "hermes",
        parent_session_id: d.parentId,
        started_at: d.startedAt,
        ended_at: null,
        end_reason: null,
        tool_call_count: 0,
        api_call_count: 0,
        input_tokens: 0,
        output_tokens: 0,
        cache_read_tokens: 0,
        reasoning_tokens: 0,
        title: d.prompt ? d.prompt.slice(0, 72) : d.taskKey,
        last_activity_description: d.liveTail || "Running Hermes subagent...",
        latest_action: d.liveTail || "Running Hermes subagent...",
        goal_preview: d.prompt || null,
        live_tail: d.liveTail || null,
        live_goal: d.prompt || null,
        status: "running",
        platform: "hermes",
      });
    }
  }

  const remainingHermesOrch: OrchestratorSession[] =
    source === "all"
      ? hermesOrch.filter((o) => !promotedHermesIds.has(o.id))
      : hermesOrch;

  const hermesModels = (hermesStats.models as Array<Record<string, unknown>>).map((m) => ({
    ...m,
    platform: "hermes" as const,
  })) as unknown as ModelUsage[];

  const hermesParentModels = (hermesStats.parent_models as Array<Record<string, unknown>>).map((m) => ({
    ...m,
    platform: "hermes" as const,
  })) as unknown as ModelUsage[];

  const hermesAnalytics = hermesStats.analytics as {
    daily?: AnalyticsBucket[];
    weekly?: AnalyticsBucket[];
    monthly?: AnalyticsBucket[];
    yearly?: AnalyticsBucket[];
    modelDaily?: Array<Record<string, unknown>>;
    totals?: AnalyticsTotals;
  };

  const sessions =
    source === "hermes"
      ? hermesSessions
      : source === "antigravity"
        ? agy.sessions
        : [...hermesSessions, ...promotedHermesSessions, ...agy.sessions].sort((a, b) => {
            const ar = a.ended_at ? 1 : 0;
            const br = b.ended_at ? 1 : 0;
            if (ar !== br) return ar - br;
            return (b.started_at || 0) - (a.started_at || 0);
          });

  const unifiedAgyOrch: OrchestratorSession[] =
    source === "all"
      ? agy.orchestrators.map((o) => {
          const directChildren = sessions.filter((s) => s.parent_session_id === o.id);
          const hasLiveChild = directChildren.some((c) => !c.ended_at);
          return {
            ...o,
            children: directChildren.length,
            ended_at: hasLiveChild ? null : o.ended_at,
            end_reason: hasLiveChild ? null : o.end_reason,
          };
        })
      : agy.orchestrators;

  const orchestrators =
    source === "hermes"
      ? remainingHermesOrch
      : source === "antigravity"
        ? agy.orchestrators
        : [...remainingHermesOrch, ...unifiedAgyOrch].sort((a, b) => {
            const ar = a.ended_at ? 1 : 0;
            const br = b.ended_at ? 1 : 0;
            if (ar !== br) return ar - br;
            return (b.last_activity || b.started_at || 0) - (a.last_activity || a.started_at || 0);
          });

  const models =
    source === "hermes"
      ? hermesModels
      : source === "antigravity"
        ? agy.models
        : [...hermesModels, ...agy.models];

  const parent_models =
    source === "hermes"
      ? hermesParentModels
      : source === "antigravity"
        ? agy.parentModels
        : [...hermesParentModels, ...agy.parentModels].sort(
            (a, b) =>
              (b.tokens || (b.input_tokens || 0) + (b.output_tokens || 0)) -
              (a.tokens || (a.input_tokens || 0) + (a.output_tokens || 0))
          );

  const analytics =
    source === "hermes"
      ? hermesAnalytics
      : source === "antigravity"
        ? agy.analytics
        : {
            daily: mergeAnalyticsBuckets(hermesAnalytics.daily, agy.analytics.daily, "day"),
            weekly: mergeAnalyticsBuckets(hermesAnalytics.weekly, agy.analytics.weekly, "week"),
            monthly: mergeAnalyticsBuckets(hermesAnalytics.monthly, agy.analytics.monthly, "month"),
            yearly: mergeAnalyticsBuckets(hermesAnalytics.yearly, agy.analytics.yearly, "year"),
            modelDaily: hermesAnalytics.modelDaily || [],
            totals: mergeTotals(hermesAnalytics.totals, agy.analytics.totals),
          };

  const filteredLive = source === "antigravity" ? [] : live;

  const series = samples.map((s) => ({
    t: s.t,
    rate:
      source === "hermes"
        ? s.rate_hermes
        : source === "antigravity"
          ? s.rate_agy
          : s.rate,
    rate_calls:
      source === "hermes"
        ? s.rate_calls_hermes
        : source === "antigravity"
          ? s.rate_calls_agy
          : s.rate_calls,
    session_rate: s.session_rate,
    session_rate_calls: s.session_rate_calls,
  }));

  return NextResponse.json(
    {
      ts: Math.round(Date.now() / 1000),
      source,
      sources: {
        hermes: hermesOrch.length + hermesSessions.length,
        antigravity: agy.orchestrators.length + agy.sessions.length,
      },
      sessions,
      models,
      parent_models,
      orchestrators,
      analytics,
      live: filteredLive,
      series,
    },
    {
      headers: { "Cache-Control": "no-store" },
    }
  );
}
