#!/usr/bin/env sh
# skills-cleaner — Betim Drenica — CTO & Co-founder, Sent.dm (https://x.com/betimdrenica) — MIT License
set -eu
TARGET="$0"
while [ -L "$TARGET" ]; do
  DIR=$(CDPATH= cd -- "$(dirname -- "$TARGET")" && pwd)
  LINK=$(readlink "$TARGET")
  case "$LINK" in
    /*) TARGET="$LINK" ;;
    *) TARGET="$DIR/$LINK" ;;
  esac
done
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$TARGET")" && pwd)
exec node "$SCRIPT_DIR/skills-cleaner.mjs" "$@"
