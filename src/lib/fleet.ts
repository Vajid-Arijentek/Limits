export interface SubagentSession {
  id: string;
  model: string;
  billing_provider?: string | null;
  parent_session_id?: string | null;
  started_at?: number | null;
  ended_at?: number | null;
  end_reason?: string | null;
  tool_call_count?: number | null;
  api_call_count?: number | null;
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_tokens?: number | null;
  reasoning_tokens?: number | null;
  title?: string | null;
  last_activity_at?: number | null;
  last_activity_description?: string | null;
  latest_action?: string | null;
  work_steps?: string[];
  goal_preview?: string | null;
  live_tail?: string | null;
  live_goal?: string | null;
  platform?: "hermes" | "antigravity";
  status?: string;
  goal?: string;
}

export interface OrchestratorSession {
  id: string;
  model: string;
  billing_provider?: string | null;
  source?: string | null;
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_tokens?: number | null;
  reasoning_tokens?: number | null;
  tokens: number;
  api_call_count?: number | null;
  started_at?: number | null;
  ended_at?: number | null;
  end_reason?: string | null;
  title?: string | null;
  last_activity_description?: string | null;
  message_count?: number | null;
  tool_call_count?: number | null;
  last_activity?: number | null;
  children: number;
  platform?: "hermes" | "antigravity";
}

export interface ModelUsage {
  model: string;
  billing_provider?: string | null;
  sessions: number;
  api_calls: number;
  input_tokens?: number;
  output_tokens?: number;
  cache_read_tokens?: number;
  reasoning_tokens?: number;
  tokens?: number;
  platform?: "hermes" | "antigravity";
}

export interface LiveTask {
  index: number;
  status: string;
  model: string;
  goal: string;
  log_bytes: number;
  tail: string;
  session_id?: string | null;
}

export interface LiveDelegation {
  id: string;
  started?: string;
  completed?: string | null;
  running: boolean;
  model: string;
  provider: string;
  parent_session_id?: string | null;
  task_count: number;
  tasks: LiveTask[];
}

export interface SeriesPoint {
  t: number;
  rate: Record<string, number>;
  rate_calls: Record<string, number>;
  session_rate?: Record<string, number>;
  session_rate_calls?: Record<string, number>;
}

export interface AnalyticsBucket {
  day?: string;
  week?: string;
  month?: string;
  year?: string;
  sessions?: number;
  input_tokens?: number;
  output_tokens?: number;
  total_tokens?: number;
  api_calls?: number;
  tool_calls?: number;
  successful?: number;
  failed?: number;
}

export interface AnalyticsTotals {
  total_sessions?: number;
  total_input_tokens?: number;
  total_output_tokens?: number;
  total_tokens?: number;
  total_api_calls?: number;
  total_tool_calls?: number;
  avg_tokens_per_session?: number;
  earliest_session?: number;
  latest_session?: number;
}

export interface Stats {
  ts: number;
  source?: "all" | "hermes" | "antigravity";
  sources?: { hermes: number; antigravity: number };
  sessions: SubagentSession[];
  models: ModelUsage[];
  parent_models: ModelUsage[];
  orchestrators: OrchestratorSession[];
  live: LiveDelegation[];
  series: SeriesPoint[];
  analytics?: {
    daily?: AnalyticsBucket[];
    weekly?: AnalyticsBucket[];
    monthly?: AnalyticsBucket[];
    yearly?: AnalyticsBucket[];
    modelDaily?: Array<Record<string, unknown>>;
    totals?: AnalyticsTotals;
  };
}

export const WINDOW_S = 900;
export const BUCKET_S = 10;

export const fmtTok = (n: number): string =>
  n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "k" : String(Math.round(n));

export const fmtT = (s: number): string =>
  s >= 3600
    ? Math.floor(s / 3600) + "h " + Math.floor((s % 3600) / 60) + "m"
    : s >= 60
      ? Math.floor(s / 60) + "m " + Math.floor(s % 60) + "s"
      : Math.floor(s) + "s";

export const fmtDuration = (startedAt?: number | null, endedAt?: number | null): string => {
  if (!startedAt || !endedAt) return "—";
  const sec = Math.max(0, endedAt - startedAt);
  if (sec > 0 && sec < 1) return `${sec.toFixed(1)}s`;
  return fmtT(sec);
};

export const clock = (t: number): string =>
  new Date(t * 1000).toLocaleTimeString([], { hour12: false });

export const ago = (t: number): string => {
  const s = Math.max(0, Date.now() / 1000 - t);
  return s < 60 ? Math.floor(s) + "s ago" : s < 3600 ? Math.floor(s / 60) + "m ago" : Math.floor(s / 3600) + "h ago";
};

export const parseStarted = (s?: string | null): number | null => {
  if (!s) return null;
  const d = new Date(s.replace(" ", "T"));
  return isNaN(d.getTime()) ? null : d.getTime() / 1000;
};

export const shortId = (id: string): string =>
  id.startsWith("local-") ? "…" + id.slice(-6) : id.length > 16 ? id.slice(-13) : id;

export function cleanTaskText(raw: string): string {
  let t = (raw || "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  t = t.replace(/^Subagent:\s*/i, "");
  t = t.replace(/^You are subagent\s+\d+\s+of\s+\d+\.?\s*/i, "");
  t = t.replace(/^You are (?:an? )?(?:the )?[^.]{2,40}\s+subagent\.?\s*/i, "");
  t = t.replace(/^(?:Your\s+)?(?:task|goal|objective|assignment)(?:\s+is)?[:\s]+/i, "");
  return t.trim();
}

export function isContextEntry(s: {
  title?: string | null;
  input_tokens?: number | null;
  output_tokens?: number | null;
  tool_call_count?: number | null;
}): boolean {
  const title = (s.title || "").trim();
  return /^CONTEXT:\s*#?\d*/i.test(title) && (s.tool_call_count || 0) === 0;
}

export function plainTitle(s: {
  goal?: string;
  goal_preview?: string | null;
  live_goal?: string | null;
  title?: string | null;
  model?: string;
}): string {
  const titleRaw = (s.title || "").trim();
  const subNum = titleRaw.match(/^You are subagent\s+(\d+\s+of\s+\d+)/i);

  const candidate =
    cleanTaskText(s.live_goal || "") ||
    cleanTaskText(s.goal || "") ||
    cleanTaskText(titleRaw) ||
    cleanTaskText(s.goal_preview || "");

  if (candidate && candidate.length > 2) {
    const prefixed = subNum && !candidate.startsWith("#") ? `#${subNum[1]} · ${candidate}` : candidate;
    const formatted = prefixed.replace(/^CONTEXT:\s*#?/i, "Context #");
    return formatted.length > 42 ? formatted.slice(0, 41) + "…" : formatted;
  }

  if (subNum) return `Subagent #${subNum[1]}`;
  if (titleRaw) {
    const t = titleRaw.replace(/^CONTEXT:\s*#?/i, "Context #");
    return t.length > 42 ? t.slice(0, 41) + "…" : t;
  }
  return s.model || "subagent";
}

export type SubagentStatus = "done" | "failed" | "queued" | "running";

export function statusOf(s: { status?: string; ended_at?: number | null; end_reason?: string | null }): SubagentStatus {
  if (s.status) {
    return s.status === "completed"
      ? "done"
      : s.status === "failed" || s.status === "error"
        ? "failed"
        : s.status === "pending"
          ? "queued"
          : "running";
  }
  if (s.ended_at) return s.end_reason === "error" ? "failed" : "done";
  return "running";
}

export function describeSubagentActivity(s: SubagentSession): string {
  const lastStep = s.work_steps && s.work_steps.length ? s.work_steps[s.work_steps.length - 1] : "";
  const raw =
    s.last_activity_description?.trim() ||
    s.live_tail?.trim() ||
    s.latest_action?.trim() ||
    lastStep?.trim() ||
    cleanTaskText(s.live_goal || "") ||
    cleanTaskText(s.goal_preview || "") ||
    "";
  if (raw) return raw;
  const st = statusOf(s);
  if (st === "running") {
    const tools = s.tool_call_count || 0;
    const apis = s.api_call_count || 0;
    return tools > 0 || apis > 0
      ? `Working · ${tools} tools · ${apis} api calls`
      : "Starting task…";
  }
  if (st === "failed" && s.end_reason) return `Ended: ${s.end_reason}`;
  return "";
}

export function collectDescendants(rootId: string, sessions: SubagentSession[]): SubagentSession[] {
  const result: SubagentSession[] = [];
  const visited = new Set<string>([rootId]);
  const queue = [rootId];

  while (queue.length > 0) {
    const parentId = queue.shift()!;
    for (const s of sessions) {
      if (s.parent_session_id === parentId && !visited.has(s.id)) {
        visited.add(s.id);
        result.push(s);
        queue.push(s.id);
      }
    }
  }

  const order: Record<string, number> = { running: 0, queued: 1, failed: 2, done: 3 };
  return result.sort((a, b) => {
    const sa = order[statusOf(a)] ?? 4;
    const sb = order[statusOf(b)] ?? 4;
    if (sa !== sb) return sa - sb;
    return (b.started_at || 0) - (a.started_at || 0);
  });
}

export function smooth(pts: number[][], yMin?: number, yMax?: number): string {
  if (pts.length < 3) {
    return pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join("");
  }
  const clamp = (y: number) =>
    yMin !== undefined && yMax !== undefined ? Math.min(yMax, Math.max(yMin, y)) : y;
  let d = "M" + pts[0][0].toFixed(1) + " " + pts[0][1].toFixed(1);
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const c1y = clamp(p1[1] + (p2[1] - p0[1]) / 6);
    const c2y = clamp(p2[1] - (p3[1] - p1[1]) / 6);
    d += `C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)} ${c1y.toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)} ${c2y.toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d;
}

export interface AggregatedModel {
  key: string;
  model: string;
  platform: "hermes" | "antigravity";
  providers: string[];
  roles: Array<"orchestrator" | "subagent">;
  sessions: number;
  apiCalls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  totalTokens: number;
}

export function aggregateModels(data: Stats): AggregatedModel[] {
  const map = new Map<string, AggregatedModel>();

  const addEntry = (m: ModelUsage, role: "orchestrator" | "subagent") => {
    const platform: "hermes" | "antigravity" =
      m.platform === "antigravity" || m.billing_provider === "antigravity"
        ? "antigravity"
        : "hermes";
    const key = `${platform}:${m.model}`;
    const tin = m.input_tokens || 0;
    const tout = m.output_tokens || 0;
    const tcache = m.cache_read_tokens || 0;
    const ttot = m.tokens != null ? m.tokens : tin + tout;

    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        key,
        model: m.model,
        platform,
        providers: m.billing_provider ? [m.billing_provider] : [],
        roles: [role],
        sessions: m.sessions || 0,
        apiCalls: m.api_calls || 0,
        inputTokens: tin,
        outputTokens: tout,
        cacheReadTokens: tcache,
        totalTokens: ttot,
      });
    } else {
      if (m.billing_provider && !existing.providers.includes(m.billing_provider)) {
        existing.providers.push(m.billing_provider);
      }
      if (!existing.roles.includes(role)) {
        existing.roles.push(role);
      }
      existing.sessions += m.sessions || 0;
      existing.apiCalls += m.api_calls || 0;
      existing.inputTokens += tin;
      existing.outputTokens += tout;
      existing.cacheReadTokens += tcache;
      existing.totalTokens += ttot;
    }
  };

  for (const m of data.parent_models || []) addEntry(m, "orchestrator");
  for (const m of data.models || []) addEntry(m, "subagent");

  return Array.from(map.values()).sort((a, b) => b.totalTokens - a.totalTokens);
}

export const niceCeil = (v: number): number => {
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
};
