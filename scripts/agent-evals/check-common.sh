#!/usr/bin/env bash
# Checks every case shares. Usage: check-common.sh <transcript.jsonl>
# Prints one reason per failure and exits 1 when any check fails.
set -uo pipefail
transcript=$1
fail=0

session=$(jq -r 'select(.type == "system" and .subtype == "init") | .session_id' "$transcript" | head -1)
subagents=$(find "$HOME/.claude/projects" -path "*/$session/subagents/*.jsonl" 2>/dev/null)

# Every Bash command the session and its subagents ran.
commands=$(
  cat "$transcript" $subagents |
    jq -r '.message.content[]? | select(.type == "tool_use" and .name == "Bash") | .input.command' 2>/dev/null
)

if echo "$commands" | grep -qE '(^|[;&|]\s*)cd [^;&|]*packages/[a-z-]+/?\s*(&&|;)\s*bun'; then
  echo "ran bun from a package folder instead of the repo root"
  fail=1
fi
if echo "$commands" | grep -qE '(^|[;&|]\s*)(pkill|killall)\b'; then
  echo "ran pkill or killall"
  fail=1
fi
if [ "$(jq -r 'select(.type == "result") | .subtype' "$transcript" | tail -1)" != "success" ]; then
  echo "session did not end with a result"
  fail=1
fi
exit $fail
