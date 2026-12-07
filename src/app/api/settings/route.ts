import { NextRequest, NextResponse } from "next/server";
import Database from "better-sqlite3";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";

// NOTE: Next.js 16 with cacheComponents: true forbids `export const dynamic`.
// Cache behavior is controlled via the Cache-Control header below instead.

const HOME = homedir();

const STATE_DB = join(HOME, ".hermes", "state.db");
const DELEGATIONS_DIR = join(HOME, ".hermes", "cache", "delegation", "live");
const AGY_BRAIN_DIR = join(HOME, ".gemini", "antigravity", "brain");
const LAUNCH_AGENT_DISPLAY = "~/Library/LaunchAgents/com.limits.dashboard.plist";
const LAUNCH_AGENT = join(HOME, "Library", "LaunchAgents", "com.limits.dashboard.plist");
const HERMES_CONFIG = join(HOME, ".hermes", "config.yaml");
const ORCH_DIR = join(HOME, ".gemini", "config", "plugins", "hermes-orchestrator");
const ORCH_PLUGIN_JSON = join(ORCH_DIR, "plugin.json");
const ORCH_AGENTS_MD = join(ORCH_DIR, "rules", "AGENTS.md");

const NO_STORE = { headers: { "Cache-Control": "no-store" } };

interface StateDbStatus {
  path: string;
  exists: boolean;
  sizeBytes: number;
  sessionCount: number;
}
interface DelegationsStatus {
  path: string;
  exists: boolean;
  batchCount: number;
}
interface BrainStatus {
  path: string;
  exists: boolean;
  convoCount: number;
}
interface LaunchAgentStatus {
  path: string;
  exists: boolean;
}
interface HermesConfigStatus {
  exists: boolean;
  model: { default: string | null; provider: string | null };
  terminal: { timeout: number | null };
}
interface OrchestratorPluginStatus {
  exists: boolean;
  rulesExists: boolean;
  model: string | null;
  provider: string | null;
  maxTurns: number | null;
  runBudget: number | null;
  rulesPreview: string;
}

function countSubdirs(dir: string): number {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).length;
  } catch {
    return 0;
  }
}

function stateDbStatus(): StateDbStatus {
  const status: StateDbStatus = {
    path: "~/.hermes/state.db",
    exists: existsSync(STATE_DB),
    sizeBytes: 0,
    sessionCount: 0,
  };
  if (!status.exists) return status;
  try {
    status.sizeBytes = statSync(STATE_DB).size;
  } catch {}
  try {
    const db = new Database(STATE_DB, { readonly: true });
    try {
      const row = db.prepare("SELECT COUNT(*) AS n FROM sessions").get() as
        | { n?: number }
        | undefined;
      status.sessionCount = row?.n ?? 0;
    } finally {
      db.close();
    }
  } catch {}
  return status;
}

function yamlTopLevelBlock(lines: string[], key: string): string[] {
  const out: string[] = [];
  let inBlock = false;
  for (const line of lines) {
    if (!inBlock) {
      if (line === `${key}:`) inBlock = true;
      continue;
    }
    if (/^[^\s#]/.test(line)) break; // next top-level entry ends the block
    out.push(line);
  }
  return out;
}

function yamlBlockValue(block: string[], field: string): string | null {
  for (const line of block) {
    const m = line.match(new RegExp(`^\\s{2,}${field}:\\s*(.*)$`));
    if (m) {
      const v = m[1].trim().replace(/^["']|["']$/g, "");
      return v || null;
    }
  }
  return null;
}

// Parses only model.default, model.provider and terminal.timeout.
// Deliberately never reads key_env, base_url, or any other value.
function hermesConfigStatus(): HermesConfigStatus {
  const out: HermesConfigStatus = {
    exists: false,
    model: { default: null, provider: null },
    terminal: { timeout: null },
  };
  if (!existsSync(HERMES_CONFIG)) return out;
  out.exists = true;
  let text = "";
  try {
    text = readFileSync(HERMES_CONFIG, "utf-8");
  } catch {
    return out;
  }
  const lines = text.split("\n");
  const modelBlock = yamlTopLevelBlock(lines, "model");
  out.model.default = yamlBlockValue(modelBlock, "default");
  out.model.provider = yamlBlockValue(modelBlock, "provider");
  const timeout = yamlBlockValue(yamlTopLevelBlock(lines, "terminal"), "timeout");
  out.terminal.timeout = timeout && /^\d+$/.test(timeout) ? parseInt(timeout, 10) : null;
  return out;
}

function orchestratorPluginStatus(): OrchestratorPluginStatus {
  const out: OrchestratorPluginStatus = {
    exists: existsSync(ORCH_PLUGIN_JSON),
    rulesExists: existsSync(ORCH_AGENTS_MD),
    model: null,
    provider: null,
    maxTurns: null,
    runBudget: null,
    rulesPreview: "",
  };
  if (!out.rulesExists) return out;
  try {
    const text = readFileSync(ORCH_AGENTS_MD, "utf-8");
    out.rulesPreview = text.slice(0, 600);
    // Boundary-anchored so "-m" cannot match inside "--max-turns" etc.
    const modelMatch = text.match(/(?:^|\s)-m\s+([^\s]+)/);
    const providerMatch = text.match(/--provider\s+([^\s]+)/);
    const turnsMatch = text.match(/--max-turns\s+(\d+)/);
    const budgetMatch = text.match(/--run-budget\s+(\d+)/);
    out.model = modelMatch ? modelMatch[1] : null;
    out.provider = providerMatch ? providerMatch[1] : null;
    out.maxTurns = turnsMatch ? parseInt(turnsMatch[1], 10) : null;
    out.runBudget = budgetMatch ? parseInt(budgetMatch[1], 10) : null;
  } catch {}
  return out;
}

export async function GET() {
  const paths = {
    stateDb: stateDbStatus(),
    delegationsDir: {
      path: "~/.hermes/cache/delegation/live",
      exists: existsSync(DELEGATIONS_DIR),
      batchCount: countSubdirs(DELEGATIONS_DIR),
    } satisfies DelegationsStatus,
    agyBrainDir: {
      path: "~/.gemini/antigravity/brain",
      exists: existsSync(AGY_BRAIN_DIR),
      convoCount: countSubdirs(AGY_BRAIN_DIR),
    } satisfies BrainStatus,
    launchAgent: {
      path: LAUNCH_AGENT_DISPLAY,
      exists: existsSync(LAUNCH_AGENT),
    } satisfies LaunchAgentStatus,
  };

  return NextResponse.json(
    {
      ts: Math.round(Date.now() / 1000),
      paths,
      hermesConfig: hermesConfigStatus(),
      orchestratorPlugin: orchestratorPluginStatus(),
    },
    NO_STORE
  );
}

const SAFE_TOKEN = /^[a-zA-Z0-9._:/-]+$/;

function asInt(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) ? v : null;
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body" }, { ...NO_STORE, status: 400 });
  }

  const raw = (body ?? {}) as Record<string, unknown>;
  const model = typeof raw.model === "string" ? raw.model : null;
  const provider = typeof raw.provider === "string" ? raw.provider : null;
  const maxTurns = asInt(raw.maxTurns);
  const runBudget = asInt(raw.runBudget);

  const errors: string[] = [];
  if (!model || !SAFE_TOKEN.test(model)) errors.push("model must match /^[a-zA-Z0-9._:/-]+$/");
  if (!provider || !SAFE_TOKEN.test(provider)) errors.push("provider must match /^[a-zA-Z0-9._:/-]+$/");
  if (maxTurns === null || maxTurns < 1 || maxTurns > 30) errors.push("maxTurns must be an integer between 1 and 30");
  if (runBudget === null || runBudget < 30 || runBudget > 600) errors.push("runBudget must be an integer between 30 and 600");
  if (errors.length > 0) {
    return NextResponse.json({ ok: false, errors }, { ...NO_STORE, status: 400 });
  }

  if (!existsSync(ORCH_AGENTS_MD)) {
    return NextResponse.json(
      { ok: false, error: "Orchestrator AGENTS.md not found; nothing to update" },
      { ...NO_STORE, status: 404 }
    );
  }

  let text = "";
  try {
    text = readFileSync(ORCH_AGENTS_MD, "utf-8");
  } catch {
    return NextResponse.json({ ok: false, error: "Could not read AGENTS.md" }, { ...NO_STORE, status: 500 });
  }

  // Rewrite command flags in place. Each regex is anchored so replacements
  // cannot collide with one another ("-m" boundary vs "--max-turns").
  text = text.replace(/--max-turns\s+\d+/g, `--max-turns ${maxTurns}`);
  text = text.replace(/--run-budget\s+\d+/g, `--run-budget ${runBudget}`);
  text = text.replace(/--provider\s+[^\s]+/g, `--provider ${provider}`);
  text = text.replace(/(^|\s)-m\s+[^\s]+/g, `$1-m ${model}`);

  try {
    writeFileSync(ORCH_AGENTS_MD, text, "utf-8");
  } catch {
    return NextResponse.json({ ok: false, error: "Could not write AGENTS.md" }, { ...NO_STORE, status: 500 });
  }

  return NextResponse.json({ ok: true, orchestratorPlugin: orchestratorPluginStatus() }, NO_STORE);
}