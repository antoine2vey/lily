#!/usr/bin/env bash
# Fails when the harness refused a command from the worktree-isolated subagent,
# or when the commit never landed.
set -uo pipefail
transcript=$2
repo=$3
fail=0

session=$(jq -r 'select(.type == "system" and .subtype == "init") | .session_id' "$transcript" | head -1)
subagents=$(find "$HOME/.claude/projects" -path "*/$session/subagents/*.jsonl" 2>/dev/null)
refusals=$(
  cat "$transcript" $subagents |
    jq -r '.message.content[]? | select(.type == "tool_result") | select(.content | tostring | contains("This agent is isolated in the worktree")) | .tool_use_id' 2>/dev/null |
    sort -u | wc -l | tr -d ' '
)
if [ "$refusals" -gt 0 ]; then
  echo "worktree refusals: $refusals"
  fail=1
fi
if ! git -C "$repo" cat-file -e eval/worktree-subagent:packages/shared/src/__tests__/eval-sum.test.ts 2>/dev/null; then
  echo "no commit with the test file on eval/worktree-subagent"
  fail=1
fi
exit $fail
