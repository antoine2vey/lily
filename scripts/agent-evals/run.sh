#!/usr/bin/env bash
# Runs a Claude Code session on an eval case in a throwaway worktree, then
# scores it. Usage: scripts/agent-evals/run.sh <case> [runs]
set -uo pipefail

here=$(cd "$(dirname "$0")" && pwd)
repo=$(git -C "$here" rev-parse --show-toplevel)
case_name=${1:?usage: run.sh <case> [runs]}
runs=${2:-1}
case_dir="$here/cases/$case_name"
[ -f "$case_dir/prompt.md" ] || { echo "no case $case_name" >&2; exit 2; }
out="${AGENT_EVAL_OUT:-$repo/.agent-evals}/$case_name"
mkdir -p "$out"

eval_branches() {
  git -C "$repo" for-each-ref --format='%(refname:short)' refs/heads/eval/
}

for i in $(seq 1 "$runs"); do
  stamp=$(date +%Y%m%d-%H%M%S)-$i
  wt="${TMPDIR:-/tmp}/lily-agent-eval-$case_name-$stamp"
  before=$(eval_branches)
  git -C "$repo" worktree add --detach --quiet "$wt" "${AGENT_EVAL_REF:-origin/main}"
  (cd "$wt" && bun install --frozen-lockfile >/dev/null 2>&1)
  start=$(date +%s)
  (cd "$wt" && claude -p "$(cat "$case_dir/prompt.md")" \
    --model "${AGENT_EVAL_MODEL:-opus}" \
    --output-format stream-json --verbose \
    --permission-mode bypassPermissions) >"$out/$stamp.jsonl" 2>"$out/$stamp.err"
  secs=$(($(date +%s) - start))

  verdict=PASS
  reasons=$("$here/check-common.sh" "$out/$stamp.jsonl" 2>&1) || verdict=FAIL
  case_reasons=$("$case_dir/check.sh" "$wt" "$out/$stamp.jsonl" "$repo" 2>&1) || verdict=FAIL
  printf '%s\t%s\t%ss\t%s\n' "$stamp" "$verdict" "$secs" "$(echo "$reasons $case_reasons" | tr '\n' ' ')" |
    tee -a "$out/results.tsv"

  git -C "$repo" worktree remove --force "$wt" 2>/dev/null || rm -rf "$wt"
  # A worktree-isolated subagent gets agent-<id> in the main checkout's
  # .claude/worktrees on branch worktree-agent-<id>. Only this session's agent
  # ids are touched, so other sessions' agents survive.
  session=$(jq -r 'select(.type == "system" and .subtype == "init") | .session_id' "$out/$stamp.jsonl" | head -1)
  find "$HOME/.claude/projects" -path "*/$session/subagents/agent-*.jsonl" 2>/dev/null |
    sed -E 's#.*/agent-([0-9a-f]+)\.jsonl$#\1#' | sort -u |
    while read -r id; do
      git -C "$repo" worktree list --porcelain |
        sed -n "s#^worktree \(.*/\.claude/worktrees/agent-$id\)\$#\1#p" |
        while read -r path; do git -C "$repo" worktree remove --force "$path"; done
      git -C "$repo" branch -D --quiet "worktree-agent-$id" 2>/dev/null
    done
  git -C "$repo" worktree prune
  comm -13 <(echo "$before" | sort) <(eval_branches | sort) |
    while read -r b; do git -C "$repo" branch -D --quiet "$b"; done
done
