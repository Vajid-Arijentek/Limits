#!/usr/bin/env bash
# setup.sh — LIMIts dashboard bootstrap
# Portable macOS/Linux bash. No hardcoded usernames or secrets; all paths
# are derived dynamically from $HOME and this script's own location.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVICE=0
REINSTALL=0

for arg in "$@"; do
  case "$arg" in
    --service)    SERVICE=1 ;;
    --reinstall)  REINSTALL=1 ;;
    *) echo "Unknown option: $arg (supported: --service, --reinstall)" >&2; exit 2 ;;
  esac
done

OS="$(uname -s)"
NODE_BIN="$(command -v node || true)"
NPM_BIN="$(command -v npm || true)"

# ---------------------------------------------------------------- (a) checks
if [ -z "$NODE_BIN" ] || [ -z "$NPM_BIN" ]; then
  echo "ERROR: node and npm must be installed and on PATH." >&2
  exit 1
fi

NODE_MAJOR="$("$NODE_BIN" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "ERROR: node >= 20 required, found $("$NODE_BIN" --version)." >&2
  exit 1
fi
echo "OK: node $("$NODE_BIN" --version) / npm $("$NPM_BIN" --version)"

# -------------------------------------------------------------- (b) install
cd "$REPO_DIR"
if [ "$REINSTALL" -eq 1 ] || [ ! -d node_modules ]; then
  if [ "$REINSTALL" -eq 1 ]; then
    echo "--reinstall passed: running npm install ..."
  else
    echo "node_modules missing: running npm install ..."
  fi
  npm install
else
  echo "node_modules present: skipping npm install (use --reinstall to force)."
fi

# ------------------------------------------- (c) hermes-orchestrator plugin
PLUGIN_DIR="$HOME/.gemini/config/plugins/hermes-orchestrator"
RULES_DIR="$PLUGIN_DIR/rules"
DEFAULT_MODEL="qwen4-35b-a3b"

mkdir -p "$RULES_DIR"

if [ ! -f "$PLUGIN_DIR/plugin.json" ]; then
  echo "Creating default $PLUGIN_DIR/plugin.json"
  cat > "$PLUGIN_DIR/plugin.json" <<'EOF'
{
  "name": "hermes-orchestrator",
  "displayName": "Hermes Orchestrator",
  "version": "1.0.0",
  "description": "Always use Gemini as a token-efficient orchestrator and delegate codebase research and edits to Hermes subagents across all projects.",
  "model": "qwen4-35b-a3b",
  "suggestedPrompts": [
    "Delegate this feature across parallel Hermes subagents and verify the build",
    "Audit this repository using parallel read-only Hermes subagents",
    "Refactor this module via a Hermes subagent and run typecheck and lint"
  ]
}
EOF
else
  echo "Kept existing plugin.json (not overwritten)."
fi

if [ ! -f "$RULES_DIR/AGENTS.md" ]; then
  echo "Creating default $RULES_DIR/AGENTS.md"
  cat > "$RULES_DIR/AGENTS.md" <<EOF
# Hermes Orchestrator Mode

Default delegation model: ${DEFAULT_MODEL}

In every project and new chat, act strictly as **Orchestrator** unless the
user explicitly asks you to edit directly:

1. **Save Gemini tokens:** Keep Gemini context focused on planning, scoping,
   coordination, and final checks.
2. **Delegate implementation and broad codebase reads to Hermes subagents.**
3. **Verify before reporting:** Run the project's typecheck/lint/tests after
   Hermes subagents finish.
EOF
else
  echo "Kept existing rules/AGENTS.md (not overwritten)."
fi

# -------------------------------------------------------------- (d) status
echo ""
echo "== Quick status =="
STATE_DB="$HOME/.hermes/state.db"
if [ -f "$STATE_DB" ]; then
  echo "hermes state.db: present ($STATE_DB, $(du -h "$STATE_DB" | cut -f1))"
else
  echo "hermes state.db: MISSING ($STATE_DB)"
fi

BRAIN_DIR="$HOME/.gemini/antigravity/brain"
if [ -d "$BRAIN_DIR" ]; then
  echo "antigravity brain: present ($BRAIN_DIR)"
else
  echo "antigravity brain: MISSING ($BRAIN_DIR)"
fi

if command -v agy >/dev/null 2>&1; then
  echo "agy CLI: $(command -v agy)"
else
  echo "agy CLI: not found on PATH"
fi

# ------------------------------------------------------- (e) --service mode
open_url() {
  # Opens a URL using whatever opener this OS provides.
  local url="$1"
  case "$OS" in
    Darwin) open "$url" ;;
    Linux)
      if command -v xdg-open >/dev/null 2>&1; then
        xdg-open "$url"
      else
        echo "URL: $url"
      fi
      ;;
    *) echo "URL: $url" ;;
  esac
}

if [ "$SERVICE" -eq 1 ]; then
  if [ "$OS" != "Darwin" ]; then
    echo "--service is macOS-only (LaunchAgents); ignoring on $OS." >&2
  else
    PLIST="$HOME/Library/LaunchAgents/com.limits.dashboard.plist"
    NEXT_BIN="$REPO_DIR/node_modules/.bin/next"
    LOG_DIR="$HOME/Library/Logs"
    mkdir -p "$HOME/Library/LaunchAgents" "$LOG_DIR"

    echo "Writing $PLIST ..."
    cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.limits.dashboard</string>
  <key>WorkingDirectory</key>
  <string>${REPO_DIR}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${NODE_BIN}</string>
    <string>${NEXT_BIN}</string>
    <string>dev</string>
    <string>-p</string>
    <string>3001</string>
    <string>-H</string>
    <string>127.0.0.1</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key>
    <string>${HOME}</string>
    <key>PATH</key>
    <string>${HOME}/.local/bin:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${LOG_DIR}/limits-dashboard.log</string>
  <key>StandardErrorPath</key>
  <string>${LOG_DIR}/limits-dashboard.err.log</string>
</dict>
</plist>
EOF

    UID_NUM="$(id -u)"
    echo "Loading LaunchAgent com.limits.dashboard ..."
    launchctl bootout "gui/${UID_NUM}/com.limits.dashboard" 2>/dev/null || true
    launchctl bootstrap "gui/${UID_NUM}" "$PLIST" || \
      launchctl load "$PLIST"

    echo "Waiting briefly for the service to come up ..."
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      sleep 1
      if lsof -iTCP:3001 -sTCP:LISTEN >/dev/null 2>&1; then break; fi
    done

    open_url "http://localhost:3001"
    echo "Service mode done. Logs: $LOG_DIR/limits-dashboard.{log,err.log}"
    exit 0
  fi
fi

# -------------------------------------------------- (f) default dev-server path
if lsof -iTCP:3001 -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Port 3001 already listening: opening dashboard."
  open_url "http://localhost:3001"
  exit 0
fi

echo "Starting dev server on http://localhost:3001 ..."
( sleep 3; open_url "http://localhost:3001" ) &
exec npm run dev -- -p 3001 -H 127.0.0.1
