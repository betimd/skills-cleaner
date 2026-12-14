#!/usr/bin/env sh
# skills-cleaner — Betim Drenica — CTO & Co-founder, Sent.dm (https://x.com/betimdrenica) — MIT License
set -eu
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec node "$SCRIPT_DIR/skills-cleaner.mjs" "$@"
