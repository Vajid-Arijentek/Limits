import { execFile } from "child_process";
import { existsSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

export interface QuotaBucket {
  id: string;
  name: string;
  description: string;
  window: string;
  remaining_fraction: number;
  reset_time: string;
}

export interface QuotaGroup {
  name: string;
  description: string;
  buckets: QuotaBucket[];
}

export interface AvailableAgyModel {
  id: string;
  label: string;
}

export interface AntigravityQuotaResponse {
  fetchedAt: number;
  description: string;
  groups: QuotaGroup[];
  models: AvailableAgyModel[];
  hasGemini: boolean;
  hasClaude: boolean;
  error: string | null;
}

const CACHE_TTL_MS = 60_000;
const ERROR_CACHE_TTL_MS = 10_000;
const EXEC_TIMEOUT_MS = 15_000;

let cache: { at: number; ttl: number; data: AntigravityQuotaResponse } | null = null;
let inflight: Promise<AntigravityQuotaResponse> | null = null;

function resolveAgy(): string {
  const envBin = process.env.AGY_BIN?.trim();
  if (envBin) return envBin;
  const local = join(homedir(), ".local", "bin", "agy");
  if (existsSync(local)) return local;
  return "agy";
}

function runAgy(args: string[]): Promise<string> {
  return execFileAsync(resolveAgy(), args, {
    timeout: EXEC_TIMEOUT_MS,
    maxBuffer: 4 * 1024 * 1024,
  }).then((r) => r.stdout);
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) ? v : 0;

function parseUsage(stdout: string): { description: string; groups: QuotaGroup[] } {
  const parsed = JSON.parse(stdout) as Record<string, unknown>;
  if (str(parsed.status) && str(parsed.status) !== "SUCCESS") {
    throw new Error(`agy usage status: ${str(parsed.status)}`);
  }
  const command = parsed.command as Record<string, unknown> | undefined;
  const data = (command?.data ?? {}) as Record<string, unknown>;
  const description = str(data.description);
  const groupsRaw = Array.isArray(data.groups) ? data.groups : [];
  const groups: QuotaGroup[] = [];
  for (const g of groupsRaw) {
    const group = (g ?? {}) as Record<string, unknown>;
    const bucketsRaw = Array.isArray(group.buckets) ? group.buckets : [];
    const buckets: QuotaBucket[] = [];
    for (const b of bucketsRaw) {
      const bucket = (b ?? {}) as Record<string, unknown>;
      buckets.push({
        id: str(bucket.id),
        name: str(bucket.name),
        description: str(bucket.description),
        window: str(bucket.window),
        remaining_fraction: num(bucket.remaining_fraction),
        reset_time: str(bucket.reset_time),
      });
    }
    groups.push({
      name: str(group.name),
      description: str(group.description),
      buckets,
    });
  }
  return { description, groups };
}

function stripAnsi(s: string): string {
  return s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
}

function parseModels(stdout: string): AvailableAgyModel[] {
  const models: AvailableAgyModel[] = [];
  for (const rawLine of stdout.split("\n")) {
    const clean = stripAnsi(rawLine).split("\r").pop()?.trim() ?? "";
    if (!clean || /^Fetching available models/i.test(clean)) continue;
    const tab = clean.indexOf("\t");
    let id: string;
    let label: string;
    if (tab > 0) {
      id = clean.slice(0, tab).trim();
      label = clean.slice(tab + 1).trim();
    } else {
      const parts = clean.split(/\s+/);
      id = parts[0] ?? "";
      label = parts.slice(1).join(" ");
    }
    if (!id || !/^[a-z0-9][a-z0-9._-]*$/i.test(id)) continue;
    models.push({ id, label: label || id });
  }
  return models;
}

function groupMentions(group: QuotaGroup, re: RegExp): boolean {
  if (re.test(group.name) || re.test(group.description)) return true;
  return group.buckets.some((b) => re.test(b.id) || re.test(b.name));
}

async function load(): Promise<AntigravityQuotaResponse> {
  const fetchedAt = Math.floor(Date.now() / 1000);
  const [usageRes, modelsRes] = await Promise.allSettled([
    runAgy(["usage", "--json"]),
    runAgy(["models"]),
  ]);

  const models = modelsRes.status === "fulfilled" ? parseModels(modelsRes.value) : [];

  if (usageRes.status === "rejected") {
    const message =
      usageRes.reason instanceof Error ? usageRes.reason.message : String(usageRes.reason);
    const data: AntigravityQuotaResponse = {
      fetchedAt,
      description: "",
      groups: [],
      models,
      hasGemini: false,
      hasClaude: false,
      error: message,
    };
    cache = { at: Date.now(), ttl: ERROR_CACHE_TTL_MS, data };
    return data;
  }

  try {
    const { description, groups } = parseUsage(usageRes.value);
    const data: AntigravityQuotaResponse = {
      fetchedAt,
      description,
      groups,
      models,
      hasGemini: groups.some((g) => groupMentions(g, /gemini/i)),
      hasClaude: groups.some((g) => groupMentions(g, /claude/i)),
      error: null,
    };
    cache = { at: Date.now(), ttl: CACHE_TTL_MS, data };
    return data;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const data: AntigravityQuotaResponse = {
      fetchedAt,
      description: "",
      groups: [],
      models,
      hasGemini: false,
      hasClaude: false,
      error: message,
    };
    cache = { at: Date.now(), ttl: ERROR_CACHE_TTL_MS, data };
    return data;
  }
}

export async function getAntigravityQuota(
  forceRefresh = false
): Promise<AntigravityQuotaResponse> {
  if (!forceRefresh && cache && Date.now() - cache.at < cache.ttl) {
    return cache.data;
  }
  if (inflight) return inflight;
  inflight = load().finally(() => {
    inflight = null;
  });
  return inflight;
}