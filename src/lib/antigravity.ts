import { existsSync, readdirSync, readFileSync, statSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import type {
  AnalyticsBucket,
  AnalyticsTotals,
  ModelUsage,
  OrchestratorSession,
  SubagentSession,
} from "./fleet";

const AGY_BRAIN = join(homedir(), ".gemini", "antigravity", "brain");

interface ToolCallEntry {
  name?: string;
  args?: Record<string, unknown>;
}

interface TranscriptLine {
  step_index?: number;
  source?: string;
  type?: string;
  status?: string;
  created_at?: string;
  content?: string;
  model?: string;
  input_tokens?: number;
  cache_read_tokens?: number;
  output_tokens?: number;
  tool_calls?: ToolCallEntry[];
}

interface SubagentLinkHint {
  childId: string;
  role?: string;
  prompt?: string;
}

export interface AntigravityHermesLink {
  sessionId: string;
  parentId: string;
  model?: string;
  provider?: string;
  prompt?: string;
  startedAt: number;
  status: "running" | "done" | "error" | "cancelled";
  liveTail?: string;
  errorSummary?: string;
}

export interface AntigravityHermesDispatch {
  id: string;
  parentId: string;
  taskKey: string;
  model?: string;
  provider?: string;
  prompt?: string;
  startedAt: number;
  logMtimeSec?: number;
  liveTail?: string;
  sessionIds: string[];
}

interface ParsedHermesTask {
  taskKey: string;
  model?: string;
  provider?: string;
  prompt?: string;
  startedAt: number;
  status: "running" | "done" | "error" | "cancelled";
  sessionIds: string[];
  logMtimeSec?: number;
  liveTail?: string;
}

interface ParsedConvo {
  id: string;
  title: string;
  model: string;
  startedAt: number;
  lastStepAt: number;
  endedAt: number | null;
  endReason: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  apiCalls: number;
  toolCalls: number;
  messageCount: number;
  modelUsage: Record<
    string,
    { inputTokens: number; outputTokens: number; cacheReadTokens: number; apiCalls: number }
  >;
  workSteps: string[];
  latestAction: string;
  goalPreview: string;
  subagentLinks: SubagentLinkHint[];
  hermesLinks: Array<{
    sessionId: string;
    model?: string;
    provider?: string;
    prompt?: string;
    startedAt: number;
    status: "running" | "done" | "error" | "cancelled";
    liveTail?: string;
    errorSummary?: string;
  }>;
  activeHermesDispatches: AntigravityHermesDispatch[];
}

const parseCache = new Map<
  string,
  { mtimeMs: number; size: number; parsed: ParsedConvo }
>();

function parseIsoSec(iso?: string): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms / 1000;
}

function extractUserPrompt(content?: string): string {
  if (!content) return "";
  const m = content.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
  const raw = m ? m[1] : content;
  return raw.replace(/\s+/g, " ").trim();
}

function parseArgString(val: unknown): string {
  if (typeof val !== "string") return "";
  let s = val.trim();
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    try {
      s = JSON.parse(s) as string;
    } catch {
      s = s.slice(1, -1);
    }
  }
  return s.replace(/\s+/g, " ").trim();
}

function formatToolStep(tc: ToolCallEntry): string {
  const name = tc.name || "tool";
  const args = tc.args || {};
  const hint =
    parseArgString(args.CommandLine) ||
    parseArgString(args.Path) ||
    parseArgString(args.focus) ||
    parseArgString(args.Role) ||
    parseArgString(args.query) ||
    parseArgString(args.toolSummary);
  return hint ? `${name}: ${hint}`.slice(0, 140) : name;
}

function extractFlagValue(cmd: string, flags: string[]): string | undefined {
  for (const f of flags) {
    const escaped = f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(
      `(?:^|\\s)${escaped}(?:=|\\s+)(?:"((?:[^"\\\\]|\\\\.)*)"|'([^']*)'|([^\\s;|&]+))`
    );
    const m = cmd.match(re);
    if (m) {
      const val = (m[1] ?? m[2] ?? m[3] ?? "").replace(/\\"/g, '"').trim();
      if (val) return val;
    }
  }
  return undefined;
}

function parseHermesCommand(
  cmd: string
): { model?: string; provider?: string; prompt?: string } | null {
  if (!cmd) return null;
  if (
    !/(?:^|[;&|\s]|\/)hermes\s+chat\b/i.test(cmd) &&
    !/(?:^|[;&|\s]|\/)hermes\s+(?=.*(?:-q\b|--query\b|--oneshot\b))/i.test(cmd)
  ) {
    return null;
  }
  return {
    model: extractFlagValue(cmd, ["-m", "--model"]),
    provider: extractFlagValue(cmd, ["--provider", "-p"]),
    prompt: extractFlagValue(cmd, ["-q", "--query"])?.slice(0, 220),
  };
}

function extractLocalSessionIds(text: string): string[] {
  const out: string[] = [];
  const matches = text.match(/\blocal-[a-f0-9]{16,}\b/gi);
  if (!matches) return out;
  for (const id of matches) {
    const norm = id.toLowerCase();
    if (!out.includes(norm)) out.push(norm);
  }
  return out;
}

function extractHermesErrorSummary(text: string): string | undefined {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const l of lines) {
    if (/billing or credits exhausted|http \d{3}|rate limit|quota|error:|exception:/i.test(l)) {
      return l.slice(0, 140);
    }
  }
  return undefined;
}

function readTaskLogOverlay(
  convoId: string,
  taskKey: string
): { sessionIds: string[]; liveTail?: string; mtimeSec?: number } {
  const logPath = join(AGY_BRAIN, convoId, ".system_generated", "tasks", `${taskKey}.log`);
  if (!existsSync(logPath)) return { sessionIds: [] };
  try {
    const st = statSync(logPath);
    const raw = readFileSync(logPath, "utf-8");
    const sessionIds = extractLocalSessionIds(raw);
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !/^session_id:/i.test(l));
    const liveTail = lines.length ? lines[lines.length - 1].slice(0, 140) : undefined;
    return {
      sessionIds,
      liveTail,
      mtimeSec: st.mtimeMs / 1000,
    };
  } catch {
    return { sessionIds: [] };
  }
}

function parseTranscript(id: string, filePath: string, mtimeMs: number): ParsedConvo | null {
  let raw = "";
  try {
    raw = readFileSync(filePath, "utf-8");
  } catch {
    return null;
  }

  const lines = raw.split("\n").filter((l) => l.trim());
  if (!lines.length) return null;

  let title = "";
  let goalPreview = "";
  let model = "antigravity";
  let startedAt: number | null = null;
  let lastStepAt: number | null = null;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let apiCalls = 0;
  let toolCalls = 0;
  let messageCount = 0;
  let lastLine: TranscriptLine | null = null;
  let pendingSubagentCall: { role?: string; prompt?: string } | null = null;
  const pendingHermesCmds: Array<{
    model?: string;
    provider?: string;
    prompt?: string;
    startedAt: number;
  }> = [];
  const hermesTasks = new Map<string, ParsedHermesTask>();

  const modelUsage: ParsedConvo["modelUsage"] = {};
  const workSteps: string[] = [];
  const subagentLinks: SubagentLinkHint[] = [];
  const hermesLinks: ParsedConvo["hermesLinks"] = [];
  const seenHermesSessionIds = new Set<string>();
  let latestAction = "";

  const pushHermesLink = (
    sessionId: string,
    meta: {
      model?: string;
      provider?: string;
      prompt?: string;
      startedAt: number;
      status: "running" | "done" | "error" | "cancelled";
      liveTail?: string;
      errorSummary?: string;
    }
  ) => {
    if (seenHermesSessionIds.has(sessionId)) {
      const existing = hermesLinks.find((l) => l.sessionId === sessionId);
      if (existing) {
        existing.status = meta.status;
        if (meta.liveTail) existing.liveTail = meta.liveTail;
        if (meta.errorSummary) existing.errorSummary = meta.errorSummary;
      }
      return;
    }
    seenHermesSessionIds.add(sessionId);
    hermesLinks.push({ sessionId, ...meta });
  };

  for (const line of lines) {
    let item: TranscriptLine;
    try {
      item = JSON.parse(line) as TranscriptLine;
    } catch {
      continue;
    }
    lastLine = item;
    messageCount += 1;

    const ts = parseIsoSec(item.created_at);
    if (ts !== null) {
      if (startedAt === null) startedAt = ts;
      lastStepAt = ts;
    }

    if (item.type === "USER_INPUT") {
      const prompt = extractUserPrompt(item.content);
      if (prompt) {
        if (!title) title = prompt.slice(0, 80);
        if (!goalPreview) goalPreview = prompt.slice(0, 220);
      }
      pendingSubagentCall = null;
      pendingHermesCmds.length = 0;
      continue;
    }

    if (item.type === "PLANNER_RESPONSE") {
      // Only synchronous cmds from the latest PLANNER_RESPONSE can still be
      // in-flight; backgrounded ones are already tracked in hermesTasks.
      pendingHermesCmds.length = 0;
      const m = item.model || model;
      model = m;
      const tin = Number(item.input_tokens) || 0;
      const tout = Number(item.output_tokens) || 0;
      const tcache = Number(item.cache_read_tokens) || 0;
      inputTokens += tin;
      outputTokens += tout;
      cacheReadTokens += tcache;
      apiCalls += 1;

      if (!modelUsage[m]) {
        modelUsage[m] = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, apiCalls: 0 };
      }
      modelUsage[m].inputTokens += tin;
      modelUsage[m].outputTokens += tout;
      modelUsage[m].cacheReadTokens += tcache;
      modelUsage[m].apiCalls += 1;

      if (Array.isArray(item.tool_calls) && item.tool_calls.length > 0) {
        toolCalls += item.tool_calls.length;
        for (const tc of item.tool_calls) {
          const step = formatToolStep(tc);
          workSteps.push(step);
          latestAction = step;
          if (tc.name === "invoke_subagent") {
            pendingSubagentCall = {
              role: parseArgString(tc.args?.Role),
              prompt: parseArgString(tc.args?.Prompt).slice(0, 180),
            };
          } else if (tc.name === "run_command") {
            const cmd = parseArgString(tc.args?.CommandLine);
            const parsedHermes = parseHermesCommand(cmd);
            if (parsedHermes) {
              pendingHermesCmds.push({
                ...parsedHermes,
                startedAt: ts ?? mtimeMs / 1000,
              });
            }
          }
        }
      } else if (typeof item.content === "string" && item.content.trim()) {
        latestAction = item.content.replace(/\s+/g, " ").trim().slice(0, 140);
      }
      continue;
    }

    if (item.type === "SYSTEM_MESSAGE" && typeof item.content === "string") {
      const taskMatch =
        item.content.match(/Task id "[^"]*?\/?(task-\d+)"/i) ||
        item.content.match(/sender=[^\s/]+\/(task-\d+)/i);
      const taskKey = taskMatch?.[1];
      if (taskKey && hermesTasks.has(taskKey)) {
        const task = hermesTasks.get(taskKey)!;
        const exitMatch = item.content.match(/Command exited with code (\d+)/i);
        const exitCode = exitMatch ? Number(exitMatch[1]) : 0;
        task.status = exitCode === 0 ? "done" : "error";
        const errorSummary =
          task.status === "error" ? extractHermesErrorSummary(item.content) : undefined;
        const sids = extractLocalSessionIds(item.content);
        for (const sid of sids) {
          if (!task.sessionIds.includes(sid)) task.sessionIds.push(sid);
          pushHermesLink(sid, {
            model: task.model,
            provider: task.provider,
            prompt: task.prompt,
            startedAt: task.startedAt,
            status: task.status,
            errorSummary,
          });
        }
      }
      continue;
    }

    if (item.type === "GENERIC" && typeof item.content === "string") {
      if (pendingSubagentCall) {
        const uuidMatches = item.content.match(
          /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
        );
        if (uuidMatches) {
          for (const uid of uuidMatches) {
            if (uid !== id && !subagentLinks.some((x) => x.childId === uid)) {
              subagentLinks.push({
                childId: uid,
                role: pendingSubagentCall.role,
                prompt: pendingSubagentCall.prompt,
              });
            }
          }
        }
        pendingSubagentCall = null;
      }

      // 1. Background task launch
      const bgTaskMatch = item.content.match(
        /Tool is running as a background task with task id:\s*(?:[^\s/]+\/)?(task-\d+)/i
      );
      if (bgTaskMatch) {
        const taskKey = bgTaskMatch[1];
        const descMatch = item.content.match(/Task Description:\s*([^\n]+)/i);
        const descHermes = descMatch ? parseHermesCommand(descMatch[1]) : null;
        const queued = pendingHermesCmds.shift();
        const hermesMeta = descHermes || queued;
        if (hermesMeta) {
          hermesTasks.set(taskKey, {
            taskKey,
            model: hermesMeta.model,
            provider: hermesMeta.provider,
            prompt: hermesMeta.prompt,
            startedAt: ts ?? queued?.startedAt ?? mtimeMs / 1000,
            status: "running",
            sessionIds: [],
          });
        }
        continue;
      }

      // 2. Background task cancelled
      const cancelMatch = item.content.match(/Task "[^"]*?\/?(task-\d+)" cancelled/i);
      if (cancelMatch) {
        const task = hermesTasks.get(cancelMatch[1]);
        if (task) task.status = "cancelled";
        continue;
      }

      // 3. Background task status output
      const statusTaskMatch = item.content.match(/Task:\s*(?:[^\s/]+\/)?(task-\d+)/i);
      if (statusTaskMatch) {
        const task = hermesTasks.get(statusTaskMatch[1]);
        if (task) {
          if (/Status:\s*DONE/i.test(item.content)) task.status = "done";
          else if (/Status:\s*(?:FAILED|ERROR)/i.test(item.content)) task.status = "error";
          for (const sid of extractLocalSessionIds(item.content)) {
            if (!task.sessionIds.includes(sid)) task.sessionIds.push(sid);
            pushHermesLink(sid, {
              model: task.model,
              provider: task.provider,
              prompt: task.prompt,
              startedAt: task.startedAt,
              status: task.status,
            });
          }
        }
        continue;
      }

      // 4. Synchronous run_command completion for queued Hermes commands
      if (pendingHermesCmds.length > 0 && !/^Created At:[^\n]*\n(?:Completed At:[^\n]*\n)?OK$/i.test(item.content.trim())) {
        const sids = extractLocalSessionIds(item.content);
        if (sids.length > 0 || /Command exited with code/i.test(item.content)) {
          const cmd = pendingHermesCmds.shift()!;
          const exitMatch = item.content.match(/Command exited with code (\d+)/i);
          const syncStatus = exitMatch && Number(exitMatch[1]) !== 0 ? "error" : "done";
          const errorSummary =
            syncStatus === "error" ? extractHermesErrorSummary(item.content) : undefined;
          for (const sid of sids) {
            pushHermesLink(sid, {
              model: cmd.model,
              provider: cmd.provider,
              prompt: cmd.prompt,
              startedAt: cmd.startedAt,
              status: syncStatus,
              errorSummary,
            });
          }
        }
      }
    }
  }

  const activeHermesDispatches: AntigravityHermesDispatch[] = [];
  for (const task of hermesTasks.values()) {
    if (task.status !== "running") continue;
    const overlay = readTaskLogOverlay(id, task.taskKey);
    for (const sid of overlay.sessionIds) {
      if (!task.sessionIds.includes(sid)) task.sessionIds.push(sid);
      pushHermesLink(sid, {
        model: task.model,
        provider: task.provider,
        prompt: task.prompt,
        startedAt: task.startedAt,
        status: "running",
        liveTail: overlay.liveTail,
      });
    }
    activeHermesDispatches.push({
      id: `${id}:${task.taskKey}`,
      parentId: id,
      taskKey: task.taskKey,
      model: task.model,
      provider: task.provider,
      prompt: task.prompt,
      startedAt: task.startedAt,
      logMtimeSec: overlay.mtimeSec,
      liveTail: overlay.liveTail,
      sessionIds: task.sessionIds,
    });
  }

  // Synchronous hermes run_command calls issued by the latest planner step
  // that have no background task id yet but may still be in-flight.
  pendingHermesCmds.forEach((cmd, idx) => {
    if (Date.now() / 1000 - cmd.startedAt < 300) {
      activeHermesDispatches.push({
        id: `${id}:sync-${idx}`,
        parentId: id,
        taskKey: `sync-${idx}`,
        model: cmd.model,
        provider: cmd.provider,
        prompt: cmd.prompt,
        startedAt: cmd.startedAt,
        sessionIds: [],
      });
    }
  });

  const nowSec = Date.now() / 1000;
  const fallbackTs = mtimeMs / 1000;
  const effectiveStart = startedAt ?? fallbackTs;
  const effectiveLast = lastStepAt ?? fallbackTs;
  const lastStatus = (lastLine?.status || "").toUpperCase();
  const isFinalTextOnly =
    lastLine?.type === "PLANNER_RESPONSE" &&
    (!lastLine.tool_calls || lastLine.tool_calls.length === 0) &&
    lastStatus === "DONE";
  const recentlyUpdated = nowSec - Math.max(effectiveLast, fallbackTs) < 45;

  const isRunning =
    lastStatus === "RUNNING" ||
    lastStatus === "PENDING" ||
    (!isFinalTextOnly && recentlyUpdated && lastLine?.type !== undefined);

  const endReason =
    lastStatus === "ERROR" || lastStatus === "FAILED"
      ? "error"
      : isRunning
        ? null
        : "completed";

  return {
    id,
    title: title || `Antigravity ${id.slice(0, 8)}`,
    model,
    startedAt: effectiveStart,
    lastStepAt: effectiveLast,
    endedAt: isRunning ? null : effectiveLast,
    endReason,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    apiCalls,
    toolCalls,
    messageCount,
    modelUsage,
    workSteps: workSteps.slice(-5),
    latestAction,
    goalPreview,
    subagentLinks,
    hermesLinks,
    activeHermesDispatches,
  };
}

function localDayKey(sec: number): string {
  const d = new Date(sec * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function localWeekKey(sec: number): string {
  const d = new Date(sec * 1000);
  const startOfYear = new Date(d.getFullYear(), 0, 1);
  const diffDays = Math.floor((d.getTime() - startOfYear.getTime()) / 86400000);
  const weekNum = Math.floor((diffDays + startOfYear.getDay()) / 7);
  return `${d.getFullYear()}-W${String(weekNum).padStart(2, "0")}`;
}

function localMonthKey(sec: number): string {
  const d = new Date(sec * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function localYearKey(sec: number): string {
  return String(new Date(sec * 1000).getFullYear());
}

function buildBuckets(
  convos: ParsedConvo[],
  keyFn: (sec: number) => string,
  field: "day" | "week" | "month" | "year",
  minStartSec?: number
): AnalyticsBucket[] {
  const map = new Map<string, AnalyticsBucket>();
  for (const c of convos) {
    if (minStartSec && c.startedAt < minStartSec) continue;
    const k = keyFn(c.startedAt);
    let b = map.get(k);
    if (!b) {
      b = {
        [field]: k,
        sessions: 0,
        input_tokens: 0,
        output_tokens: 0,
        total_tokens: 0,
        api_calls: 0,
        tool_calls: 0,
        successful: 0,
        failed: 0,
      };
      map.set(k, b);
    }
    b.sessions = (b.sessions || 0) + 1;
    b.input_tokens = (b.input_tokens || 0) + c.inputTokens;
    b.output_tokens = (b.output_tokens || 0) + c.outputTokens;
    b.total_tokens = (b.total_tokens || 0) + c.inputTokens + c.outputTokens;
    b.api_calls = (b.api_calls || 0) + c.apiCalls;
    b.tool_calls = (b.tool_calls || 0) + c.toolCalls;
    if (c.endReason === "error") {
      b.failed = (b.failed || 0) + 1;
    } else {
      b.successful = (b.successful || 0) + 1;
    }
  }
  return Array.from(map.values()).sort((a, b) =>
    String(b[field] || "").localeCompare(String(a[field] || ""))
  );
}

export interface AntigravityStats {
  orchestrators: OrchestratorSession[];
  sessions: SubagentSession[];
  models: ModelUsage[];
  parentModels: ModelUsage[];
  modelSnapshot: Record<string, { tok: number; calls: number }>;
  sessionSnapshot: Record<string, { tok: number; calls: number }>;
  hermesLinks: AntigravityHermesLink[];
  activeHermesDispatches: AntigravityHermesDispatch[];
  analytics: {
    daily: AnalyticsBucket[];
    weekly: AnalyticsBucket[];
    monthly: AnalyticsBucket[];
    yearly: AnalyticsBucket[];
    totals: AnalyticsTotals;
  };
}

export function loadAntigravityStats(): AntigravityStats {
  const empty: AntigravityStats = {
    orchestrators: [],
    sessions: [],
    models: [],
    parentModels: [],
    modelSnapshot: {},
    sessionSnapshot: {},
    hermesLinks: [],
    activeHermesDispatches: [],
    analytics: {
      daily: [],
      weekly: [],
      monthly: [],
      yearly: [],
      totals: {
        total_sessions: 0,
        total_input_tokens: 0,
        total_output_tokens: 0,
        total_tokens: 0,
        total_api_calls: 0,
        total_tool_calls: 0,
        avg_tokens_per_session: 0,
      },
    },
  };

  if (!existsSync(AGY_BRAIN)) return empty;

  const convos: ParsedConvo[] = [];
  let dirs: string[] = [];
  try {
    dirs = readdirSync(AGY_BRAIN);
  } catch {
    return empty;
  }

  for (const id of dirs) {
    if (id.startsWith(".")) continue;
    const tp = join(AGY_BRAIN, id, ".system_generated", "logs", "transcript.jsonl");
    if (!existsSync(tp)) continue;
    try {
      const st = statSync(tp);
      const cached = parseCache.get(id);
      if (
        cached &&
        cached.mtimeMs === st.mtimeMs &&
        cached.size === st.size &&
        cached.parsed.endedAt !== null &&
        cached.parsed.activeHermesDispatches.length === 0
      ) {
        convos.push(cached.parsed);
        continue;
      }
      const parsed = parseTranscript(id, tp, st.mtimeMs);
      if (parsed) {
        parseCache.set(id, { mtimeMs: st.mtimeMs, size: st.size, parsed });
        convos.push(parsed);
      }
    } catch {}
  }

  if (!convos.length) return empty;

  // Map child conversation links from invoke_subagent calls
  const parentByChild = new Map<string, { parentId: string; role?: string; prompt?: string }>();
  const childrenCountByParent = new Map<string, number>();
  const convoIds = new Set(convos.map((c) => c.id));

  for (const c of convos) {
    for (const link of c.subagentLinks) {
      if (convoIds.has(link.childId) && !parentByChild.has(link.childId)) {
        parentByChild.set(link.childId, {
          parentId: c.id,
          role: link.role,
          prompt: link.prompt,
        });
        childrenCountByParent.set(c.id, (childrenCountByParent.get(c.id) || 0) + 1);
      }
    }
  }

  const orchestrators: OrchestratorSession[] = [];
  const sessions: SubagentSession[] = [];
  const parentModelAgg = new Map<string, ModelUsage>();
  const subModelAgg = new Map<string, ModelUsage>();
  const modelSnapshot: Record<string, { tok: number; calls: number }> = {};
  const sessionSnapshot: Record<string, { tok: number; calls: number }> = {};

  const sortedConvos = [...convos].sort((a, b) => b.lastStepAt - a.lastStepAt);

  for (const c of sortedConvos) {
    const tot = c.inputTokens + c.outputTokens;
    sessionSnapshot[c.id] = { tok: tot, calls: c.apiCalls };

    for (const [m, mu] of Object.entries(c.modelUsage)) {
      const prevSnap = modelSnapshot[m] || { tok: 0, calls: 0 };
      modelSnapshot[m] = {
        tok: prevSnap.tok + mu.inputTokens + mu.outputTokens,
        calls: prevSnap.calls + mu.apiCalls,
      };

      const targetMap = parentByChild.has(c.id) ? subModelAgg : parentModelAgg;
      const existing = targetMap.get(m) || {
        model: m,
        billing_provider: "antigravity",
        sessions: 0,
        api_calls: 0,
        input_tokens: 0,
        output_tokens: 0,
        cache_read_tokens: 0,
        tokens: 0,
        platform: "antigravity" as const,
      };
      existing.sessions += 1;
      existing.api_calls += mu.apiCalls;
      existing.input_tokens = (existing.input_tokens || 0) + mu.inputTokens;
      existing.output_tokens = (existing.output_tokens || 0) + mu.outputTokens;
      existing.cache_read_tokens = (existing.cache_read_tokens || 0) + mu.cacheReadTokens;
      existing.tokens = (existing.tokens || 0) + mu.inputTokens + mu.outputTokens;
      targetMap.set(m, existing);
    }

    const parentLink = parentByChild.get(c.id);
    if (parentLink) {
      sessions.push({
        id: c.id,
        model: c.model,
        billing_provider: "antigravity",
        parent_session_id: parentLink.parentId,
        started_at: c.startedAt,
        ended_at: c.endedAt,
        end_reason: c.endReason,
        tool_call_count: c.toolCalls,
        api_call_count: c.apiCalls,
        input_tokens: c.inputTokens,
        output_tokens: c.outputTokens,
        cache_read_tokens: c.cacheReadTokens,
        reasoning_tokens: 0,
        title: parentLink.role || c.title,
        last_activity_description: c.endedAt ? null : c.latestAction || null,
        latest_action: c.latestAction || null,
        work_steps: c.workSteps,
        goal_preview: parentLink.prompt || c.goalPreview || null,
        platform: "antigravity",
      });
    } else {
      orchestrators.push({
        id: c.id,
        model: c.model,
        billing_provider: "antigravity",
        source: "antigravity",
        input_tokens: c.inputTokens,
        output_tokens: c.outputTokens,
        cache_read_tokens: c.cacheReadTokens,
        reasoning_tokens: 0,
        tokens: tot,
        api_call_count: c.apiCalls,
        started_at: c.startedAt,
        ended_at: c.endedAt,
        end_reason: c.endReason,
        title: c.title,
        last_activity_description: c.endedAt ? null : c.latestAction || null,
        message_count: c.messageCount,
        tool_call_count: c.toolCalls,
        last_activity: c.lastStepAt,
        children: childrenCountByParent.get(c.id) || 0,
        platform: "antigravity",
      });
    }
  }

  const nowSec = Date.now() / 1000;
  const daily = buildBuckets(sortedConvos, localDayKey, "day", nowSec - 30 * 86400);
  const weekly = buildBuckets(sortedConvos, localWeekKey, "week", nowSec - 84 * 86400);
  const monthly = buildBuckets(sortedConvos, localMonthKey, "month", nowSec - 365 * 86400);
  const yearly = buildBuckets(sortedConvos, localYearKey, "year");

  let totalIn = 0;
  let totalOut = 0;
  let totalApis = 0;
  let totalTools = 0;
  let earliest = Number.POSITIVE_INFINITY;
  let latest = 0;

  for (const c of sortedConvos) {
    totalIn += c.inputTokens;
    totalOut += c.outputTokens;
    totalApis += c.apiCalls;
    totalTools += c.toolCalls;
    if (c.startedAt < earliest) earliest = c.startedAt;
    if (c.startedAt > latest) latest = c.startedAt;
  }

  const totalTokens = totalIn + totalOut;

  const hermesLinks: AntigravityHermesLink[] = [];
  const activeHermesDispatches: AntigravityHermesDispatch[] = [];
  const seenHermesSess = new Set<string>();
  for (const c of sortedConvos) {
    for (const hl of c.hermesLinks) {
      if (seenHermesSess.has(hl.sessionId)) continue;
      seenHermesSess.add(hl.sessionId);
      hermesLinks.push({ ...hl, parentId: c.id });
    }
    for (const d of c.activeHermesDispatches) {
      activeHermesDispatches.push(d);
    }
  }

  return {
    orchestrators: orchestrators.slice(0, 60),
    sessions: sessions.slice(0, 200),
    models: Array.from(subModelAgg.values()).sort(
      (a, b) => (b.tokens || 0) - (a.tokens || 0)
    ),
    parentModels: Array.from(parentModelAgg.values()).sort(
      (a, b) => (b.tokens || 0) - (a.tokens || 0)
    ),
    modelSnapshot,
    sessionSnapshot,
    hermesLinks,
    activeHermesDispatches,
    analytics: {
      daily,
      weekly,
      monthly,
      yearly,
      totals: {
        total_sessions: sortedConvos.length,
        total_input_tokens: totalIn,
        total_output_tokens: totalOut,
        total_tokens: totalTokens,
        total_api_calls: totalApis,
        total_tool_calls: totalTools,
        avg_tokens_per_session: sortedConvos.length
          ? totalTokens / sortedConvos.length
          : 0,
        earliest_session: Number.isFinite(earliest) ? earliest : undefined,
        latest_session: latest || undefined,
      },
    },
  };
}
