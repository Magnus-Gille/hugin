#!/usr/bin/env bash
# Stop-hook for remote Claude Code sessions (HUGIN-430).
# Runs scripts/check.sh only when CLAUDE_CODE_REMOTE=true.
# Blocks stop with exit 2 + stderr on failure, capped at 3 consecutive failures
# (2 blocks, then allows stop). Fails open (exit 0) if state cannot be persisted.
set -uo pipefail

if [[ "${CLAUDE_CODE_REMOTE:-}" != "true" ]]; then
  exit 0
fi

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if [[ ! -f "$REPO_ROOT/scripts/check.sh" ]]; then
  exit 0
fi

MAX_ATTEMPTS="${CLAUDE_STOP_HOOK_MAX_ATTEMPTS:-3}"
if ! [[ "$MAX_ATTEMPTS" =~ ^[1-9][0-9]*$ ]]; then
  MAX_ATTEMPTS=3
fi

RAW_SESSION_ID="${CLAUDE_CODE_SESSION_ID:-${CLAUDE_CODE_REMOTE_SESSION_ID:-${CLAUDE_SESSION_ID:-default}}}"
SESSION_KEY="$(printf '%s' "$RAW_SESSION_ID" | tr -cd 'A-Za-z0-9._-')"
[[ -n "$SESSION_KEY" ]] || SESSION_KEY="default"
STATE_DIR="${CLAUDE_STOP_HOOK_STATE_DIR:-$REPO_ROOT/.claude/state}"
if ! mkdir -p "$STATE_DIR" 2>/dev/null || ! chmod 700 "$STATE_DIR" 2>/dev/null; then
  echo "stop-hook: cannot create state dir; allowing stop." >&2
  exit 0
fi
COUNTER_FILE="${STATE_DIR}/${SESSION_KEY}.attempts"
if [[ -L "$COUNTER_FILE" ]]; then
  echo "stop-hook: refusing symlinked counter file; allowing stop." >&2
  exit 0
fi

ATTEMPTS=0
if [[ -f "$COUNTER_FILE" ]]; then
  read -r RAW_ATTEMPTS < "$COUNTER_FILE" || true
  [[ "$RAW_ATTEMPTS" =~ ^[0-9]+$ ]] && ATTEMPTS="$RAW_ATTEMPTS"
fi

if bash "$REPO_ROOT/scripts/check.sh" </dev/null >&2; then
  rm -f "$COUNTER_FILE"
  exit 0
fi

ATTEMPTS=$((ATTEMPTS + 1))
if ! printf '%s\n' "$ATTEMPTS" > "$COUNTER_FILE" 2>/dev/null; then
  echo "stop-hook: cannot persist attempt counter; allowing stop." >&2
  exit 0
fi

if (( ATTEMPTS >= MAX_ATTEMPTS )); then
  echo "stop-hook: scripts/check.sh failed (attempt ${ATTEMPTS}/${MAX_ATTEMPTS}); retry cap reached, allowing stop." >&2
  rm -f "$COUNTER_FILE"
  exit 0
fi

echo "stop-hook: scripts/check.sh failed (attempt ${ATTEMPTS}/${MAX_ATTEMPTS}); fix failures before stopping." >&2
exit 2
