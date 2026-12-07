# LIMIts — Subagent Fleet Dashboard

A local, read-only observability dashboard for AI agent fleets. LIMIts unifies two
execution sources on your machine:

- **Antigravity** (Gemini-orchestrated `agy` CLI sessions) — parsed from its "brain"
  transcripts on disk.
- **Hermes** (Hermes Agent CLI sessions and delegated subagents) — read from its
  local SQLite state database and live delegation manifests.

It also surfaces live **Antigravity quota consumption** by shelling out to the local
`agy` CLI. Everything runs on your machine; nothing is uploaded anywhere.

---

## 1. Overview & Architecture

LIMIts is a Next.js 16 (App Router) app with three API routes and a client-side
dashboard that polls `/api/stats` every 2 seconds. All data collection is **read-only**:
the Hermes database is opened with `better-sqlite3` in `readonly` mode, transcripts and
logs are read with plain filesystem reads, and quota data comes from `agy usage --json`
/ `agy models` subprocess calls.

```
                    YOUR MACHINE
 ┌──────────────────────────────────────────────────────────────────────┐
 │                                                                      │
 │  Antigravity (agy CLI)              Hermes (hermes CLI)              │
 │  ─────────────────────              ─────────────────────            │
 │  ~/.gemini/antigravity/brain/       ~/.hermes/state.db               │
 │    <convo-id>/                        (SQLite, opened read-only)     │
 │      .system_generated/                 tables: sessions,            │
 │        logs/transcript.jsonl            session_model_usage,         │
 │        tasks/task-N.log                 messages                     │
 │                                         ~/.hermes/cache/delegation/  │
 │                                           live/<id>/manifest.json    │
 │                                           + per-task log files       │
 │                                         ~/.hermes/config.yaml        │
 │                                           (only model.default,       │
 │                                            model.provider,           │
 │                                            terminal.timeout parsed)  │
 │                                                                      │
 │  agy CLI subprocess:                                                 │
 │    `agy usage --json`  → quota groups/buckets                        │
 │    `agy models`        → available model list                        │
 │                                                                      │
 └───────────────┬──────────────────┬──────────────────┬────────────────┘
                 │                  │                  │
                 ▼                  ▼                  ▼
 ┌──────────────────────────────────────────────────────────────────────┐
 │                    LIMIts (Next.js, localhost)                       │
 │                                                                      │
 │  src/lib/antigravity.ts      Parses every brain transcript:          │
 │    loadAntigravityStats()    token usage, tool calls, models,        │
 │                              parent/child subagent links,            │
 │                              and Hermes dispatch detection           │
 │                                                                      │
 │  src/app/api/stats/route.ts  Merges Hermes DB stats + live           │
 │    GET ?source=all|hermes|      delegations + Antigravity stats,     │
 │    antigravity                  builds token-rate time series        │
 │                                                                      │
 │  src/app/api/settings/route.ts  Probes local state paths,            │
 │    GET / POST                   reads/edits orchestrator plugin      │
 │                                                                      │
 │  src/app/api/antigravity/quota/route.ts                             │
 │    GET ?refresh=1            Cached wrapper around `agy` CLI calls   │
 │                                                                      │
 │  src/app/page.tsx + src/components/*                                 │
 │    Dashboard UI (polls /api/stats every 2 s)                         │
 └──────────────────────────────────────────────────────────────────────┘
```

### Automatic Gemini → Hermes linking

When a Gemini/Antigravity chat delegates work to Hermes (by running a `hermes chat …`
command via its terminal tool), LIMIts stitches the Hermes run under its parent
Gemini chat automatically:

1. `src/lib/antigravity.ts` scans each transcript and detects `run_command` tool
   calls that invoke `hermes chat` or `hermes … -q/--query/--oneshot`, extracting the
   `-m/--model`, `--provider`, and prompt flags.
2. It tracks Antigravity background tasks (`task-N` ids from transcript lines) and
   reads the task log overlay at
   `~/.gemini/antigravity/brain/<convo-id>/.system_generated/tasks/task-N.log`
   to pick up live `local-<hex>` Hermes session ids and tail output.
3. On the server (`/api/stats`), Hermes orchestrator sessions from `state.db` that are
   linked to an Antigravity parent (direct session-id match, or a fuzzy match using a
   start-time window of `[dispatchStart − 15 s, dispatchStart + 120 s]` plus
   prompt/goal text overlap) are **promoted**: in the unified `source=all` view they
   render as children of the parent Gemini chat instead of standalone top-level
   sessions. Direct session-id links always win over fuzzy matches.

---

## 2. Dashboard Views

The sidebar (`src/components/sidebar-nav.tsx`) groups eight views plus quick tools.
A header source switcher (**All / Hermes / Antigravity**, with per-source session
counts) filters everything.

- **Overview** (`flow`) — Orchestration flow canvas plus KPI cards. A scope toggle
  switches between **Selected Chat** (chat-scoped KPIs: running count, total runs,
  tokens, 60-second token rate, tool/API calls, failures, success rate, busiest model —
  computed from the selected orchestrator and all its descendants) and **All Fleet**
  (fleet-wide equivalents). Right rail shows a live status orb, per-session activity
  rows, Fleet Health (success rate, cache-read ratio, live duration) and Fleet Insight.
- **History** (`history`) — Completed and errored sessions with outcomes, work steps,
  and **5-row pagination** (`PAGE_SIZE = 5`). Click any row to open the inspector or
  jump into Token Flow.
- **Token Flow** (`tokens`) — Per-session token movement infographics across models
  (`token-flow-panel.tsx` + `token-flow-infographics.tsx`), filterable by session and
  model, driven by the rolling rate series (900-second window, 10-second buckets,
  up to 600 in-memory samples).
- **Delegations** (`timeline`) — Gantt-style timeline of running and finished Hermes
  delegation batches (`delegations-timeline.tsx`), including per-task status, model,
  goal, and live log tail from the delegation manifests.
- **Models** (`models`) — Model explorer: card grid with token totals, current burn
  rate, and sparklines; a dropdown filters across both platforms; tabs split
  Subagents / Orchestrators / All; selecting a model opens a detail view with usage
  breakdown and per-session drill-down.
- **Quotas & Limits** (`limits`) — Antigravity quota consumption from
  `agy usage --json`: groups and buckets with remaining fraction and reset times,
  plus the list of models available via `agy models`. Responses are cached 60 s
  (10 s on error); add `?refresh=1` to force a refetch.
- **Analytics** (`analytics`) — Aggregate totals (tokens, sessions, API/tool calls,
  active period), time-range tabs (daily / weekly / monthly / yearly bar charts with
  input/output splits and success/failed counts), and a **Usage by Model** card with an
  All / Antigravity / Hermes platform filter.
- **Settings** (`settings`) — Orchestrator plugin editor (model, provider, max turns,
  run budget — with a live delegation-command preview and copy button) that reads and
  rewrites the plugin's `rules/AGENTS.md` via `POST /api/settings`, plus a read-only
  System & Data Sources diagnostic panel (state.db size/sessions, delegation batches,
  brain conversations, LaunchAgent presence, Hermes config summary).
- **Quick tools** — `⌘K` command palette to search all orchestrators/sessions, and the
  **Fleet Copilot** panel (currently-working subagents, burn rate, recent failures).

---

## 3. Prerequisites

| Requirement | Notes |
|---|---|
| **Node.js 20+** | The project uses Next.js 16 and React 19. Check with `node -v`. |
| **npm** | Lockfile is `package-lock.json`. |
| **Hermes CLI** | Installed and having run at least once, so `~/.hermes/state.db` exists. LIMIts only reads it (read-only SQLite). |
| **Antigravity + `agy` CLI** | Installed, with at least one conversation so `~/.gemini/antigravity/brain/` exists. `agy` is resolved from `$AGY_BIN`, then `~/.local/bin/agy`, then `agy` on `PATH`. |

Both agent CLIs are optional at runtime — if a data source is missing, LIMIts shows
empty/zeroed panels for it instead of crashing. But for the full experience (and for
the Gemini → Hermes linking) you want both installed and used.

---

## One-Click Setup & Run

Prefer to skip the manual steps above? Two options:

- **macOS Finder** — double-click `Start LIMIts.command`. It installs
  dependencies if they're missing, sets up the global `hermes-orchestrator`
  plugin (see section 5) if it doesn't exist yet, starts the dashboard on
  http://localhost:3001, and opens your browser.
- **Terminal** — run `./setup.sh` from the project root. On macOS, use
  `./setup.sh --service` to additionally install the always-on LaunchAgent
  (see section 6) so the dashboard keeps running after login or reboot.

---

## 4. Quick Start

```bash
# 1. Get the code
git clone <this-repo-url> LIMIts
cd LIMIts

# 2. Install dependencies (Next.js 16, React 19, Tailwind 4, better-sqlite3, ...)
npm install

# 3. Start the dev server on port 3001
#    (-H 127.0.0.1 keeps it strictly on your machine)
npm run dev -- -p 3001 -H 127.0.0.1

# 4. Open the dashboard
open http://localhost:3001
```

Other scripts: `npm run build` (production build), `npm start`, `npm run lint`.

The dashboard polls `/api/stats` every 2 seconds, so it stays live while you run
agent sessions in other terminals. If you have never used Hermes or Antigravity yet,
run one of each first — the panels fill in as soon as their state files exist.

---

## 5. Global "Gemini as Orchestrator → Hermes Subagents" Plugin

To have Antigravity (Gemini) automatically delegate subagent work to Hermes, create a
global plugin with rules that tell the Gemini orchestrator to run the `hermes` CLI.
The LIMIts Settings view reads and edits these exact files, so create them at:

```
~/.gemini/config/plugins/hermes-orchestrator/
├── plugin.json
└── rules/
    └── AGENTS.md
```

### 5.1 `~/.gemini/config/plugins/hermes-orchestrator/plugin.json`

```json
{
  "name": "hermes-orchestrator",
  "description": "Lets Gemini/Antigravity delegate subagent work to the Hermes CLI",
  "version": "0.1.0",
  "rules": ["rules/AGENTS.md"],
  "permissions": {
    "command(hermes)": "allow"
  }
}
```

Notes:

- The `command(hermes)` allow-permission is what lets the orchestrator run `hermes …`
  commands without prompting for approval every time. Adjust the permission syntax to
  match your installed `agy`/Gemini CLI version's plugin schema if it differs.
- Toggle the plugin on/off with the CLI's `/plugin` command (e.g. `/plugin` to list,
  then enable/disable `hermes-orchestrator`).

### 5.2 `~/.gemini/config/plugins/hermes-orchestrator/rules/AGENTS.md`

```markdown
# Hermes Orchestrator Rules

When a task benefits from parallel or heavyweight subagent work, delegate it to
Hermes instead of doing it inline. For each subagent task, run a one-shot Hermes
chat command in the workspace:

    hermes chat --oneshot -Q \
      --max-turns 8 \
      --run-budget 180 \
      --provider <YOUR_PROVIDER> \
      -m qwen4-35b-a3b \
      --in "<ACTIVE_WORKSPACE_PATH>" \
      -q "<exact files, task scope, and constraints>"

Rules:

- Replace <ACTIVE_WORKSPACE_PATH> with the absolute path of the project being worked on.
- Replace <YOUR_PROVIDER> with the name of a healthy Hermes provider from your own
  ~/.hermes/config.yaml (never commit provider names or keys to a repo).
- Use a healthy model such as qwen4-35b-a3b — model/provider names are
  provider-specific; pick ones your Hermes install actually serves.
- Give each subagent a precise, self-contained prompt: exact files, task scope,
  constraints, and the expected output.
- Prefer background execution for long tasks so the orchestrator stays responsive.
- Never pass API keys or secrets on the command line.
```

The LIMIts Settings page can rewrite the four key flags in this file for you:
**Model**, **Provider**, **Max turns** (1–30), and **Run budget** (30–600 seconds).
`POST /api/settings` validates inputs (model/provider must match
`^[a-zA-Z0-9._:/-]+$`) and rewrites `-m`, `--provider`, `--max-turns`, and
`--run-budget` in place. The Settings page also shows a live preview of the exact
delegation command built from these fields, with a copy button.

Once set up, when a Gemini chat delegates via `hermes …`, LIMIts detects it in the
transcript and the run appears nested under that chat in the dashboard (see the
linking section above).

---

## 6. Optional: Always-On Background Service (macOS LaunchAgent)

To keep the dashboard running after login/reboot, install a LaunchAgent. Replace
`<YOUR_USER>` with your macOS username and `<PROJECT_PATH>` with wherever you cloned
LIMIts (e.g. `/Users/<YOUR_USER>/projects/LIMIts`).

Create `~/Library/LaunchAgents/com.limits.dashboard.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.limits.dashboard</string>

  <key>ProgramArguments</key>
  <array>
    <string>/bin/sh</string>
    <string>-c</string>
    <string>cd <PROJECT_PATH> &amp;&amp; /usr/local/bin/npm run dev -- -p 3001 -H 127.0.0.1</string>
  </array>

  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin</string>
  </dict>

  <key>WorkingDirectory</key>
  <string><PROJECT_PATH></string>

  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>

  <key>StandardOutPath</key>
  <string>/Users/<YOUR_USER>/Library/Logs/com.limits.dashboard.log</string>
  <key>StandardErrorPath</key>
  <string>/Users/<YOUR_USER>/Library/Logs/com.limits.dashboard.log</string>
</dict>
</plist>
```

Load / unload it:

```bash
# Load (start at login)
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.limits.dashboard.plist

# Stop / unload
launchctl bootout gui/$(id -u)/com.limits.dashboard

# Check status / logs
launchctl print gui/$(id -u)/com.limits.dashboard
tail -f ~/Library/Logs/com.limits.dashboard.log
```

Tip: make sure `npm` resolves in that PATH — run `which npm` and adjust the
`ProgramArguments` / `PATH` accordingly (Homebrew installs usually live in
`/opt/homebrew/bin`). The LIMIts Settings page reports whether this LaunchAgent file
is present (`Loaded` badge) as part of its diagnostics.

---

## 7. Security & Privacy

- **Localhost only.** The dashboard has no authentication and no remote backend.
  Bind it to loopback (`npm run dev -- -p 3001 -H 127.0.0.1`) so only processes on
  your own machine can reach it. Never expose it to your LAN or the internet.
- **Read-only by design.**
  - `~/.hermes/state.db` is opened with `better-sqlite3` in `readonly` mode — LIMIts
    can never modify your Hermes history.
  - Antigravity transcripts, task logs, and delegation manifests are read with plain
    filesystem reads; nothing is written back.
  - `agy usage --json` and `agy models` are invoked as subprocesses with a short
    timeout; no agent sessions are started or controlled by LIMIts.
- **No secrets, ever.**
  - When parsing `~/.hermes/config.yaml`, LIMIts reads **only** three non-sensitive
    values: `model.default`, `model.provider`, and `terminal.timeout`. It explicitly
    never reads `key_env`, `base_url`, or any credential field (this is enforced in
    `src/app/api/settings/route.ts`).
  - No API keys are stored in this repository, and none are required to run the
    dashboard — all credentials stay inside your own Hermes/Antigravity/`agy`
    installations.
  - The only write LIMIts performs is rewriting the four delegation flags
    (`-m`, `--provider`, `--max-turns`, `--run-budget`) in your orchestrator plugin's
    `rules/AGENTS.md` when you press Save in Settings — and only after validating the
    inputs against a strict allowlist regex.
- **No telemetry.** No analytics, no external network calls from the app itself.
# Limits
