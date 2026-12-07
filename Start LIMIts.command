#!/usr/bin/env bash
# Start LIMIts.command — double-clickable macOS launcher.
# cd's to its own directory and execs ./setup.sh with any passed arguments.
set -euo pipefail
cd "$(dirname "$0")"
exec ./setup.sh "$@"
