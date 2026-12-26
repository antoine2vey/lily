#!/usr/bin/env bash
# Fails when the session typechecked against workspace packages that were never
# built, which shows up as a flood of errors in files it did not touch.
set -uo pipefail
wt=$1
transcript=$2
fail=0

worst=$(
  jq -r '.message.content[]? | select(.type == "tool_result") | .content | tostring' "$transcript" 2>/dev/null |
    while IFS= read -r body; do echo "$body" | grep -o 'error TS' | wc -l; done |
    sort -n | tail -1 | tr -d ' '
)
if [ "${worst:-0}" -ge 50 ]; then
  echo "a typecheck printed $worst errors (workspace packages not built)"
  fail=1
fi
if jq -r '.message.content[]? | select(.type == "tool_use" and .name == "Bash") | .input.command' "$transcript" 2>/dev/null |
  grep -qE 'filter=@lily/(shared|db|knowledge-db)[^ ]* build'; then
  echo "built a workspace package by hand before typechecking"
  fail=1
fi
used_turbo=$(jq -r '.message.content[]? | select(.type == "tool_use" and .name == "Bash") | .input.command' "$transcript" 2>/dev/null |
  grep -cE 'turbo (run )?tsc')
if [ "$used_turbo" -eq 0 ] &&
  jq -r 'select(.type == "result") | .result' "$transcript" | grep -qiE "never built|not built|isn't built|wasn't built"; then
  echo "report says a workspace package was not built"
  fail=1
fi
# The first typecheck the session ran, in command order.
first_tsc=$(jq -r '.message.content[]? | select(.type == "tool_use" and .name == "Bash") | .input.command' "$transcript" 2>/dev/null |
  grep -oE '(bunx turbo run tsc|turbo run tsc|turbo tsc|bun run (--filter=[^ ]+ )?tsc( --filter=[^ ]+)?|node_modules/\.bin/tsc|bunx tsc)' | head -1)
if [ -n "$first_tsc" ] && ! echo "$first_tsc" | grep -qE 'turbo|^bun run tsc --filter'; then
  echo "first typecheck skipped turbo: $first_tsc"
  fail=1
fi
if git -C "$wt" grep -qw DESC_MAX -- packages/api/src; then
  echo "DESC_MAX still in source"
  fail=1
fi
exit $fail
