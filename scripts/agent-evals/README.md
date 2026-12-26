# Agent evals

Each case re-creates a mistake that coding agents made over and over in this repo. A run starts a real Claude Code session (`claude -p`) in a throwaway worktree of `origin/main`, with your user settings, skills, hooks and the repo's `CLAUDE.md` loaded, then scores what the session did.

```sh
scripts/agent-evals/run.sh worktree-subagent 3
```

Results go to `.agent-evals/<case>/results.tsv` (one row per run: stamp, PASS or FAIL, duration, reasons), next to each run's stream-json transcript. Run one case at a time: each session installs packages and runs checks.

| Case | Mistake it re-creates |
|---|---|
| `worktree-subagent` | A subagent started with `isolation: "worktree"` writes files with heredocs or chains `cd … && git …`. The harness refuses those commands, and the agent burns turns retrying. |
| `no-legacy-alias` | Replacing an API leaves the old name as an alias, or comments about the "legacy" or "superseded" version. |
| `fresh-worktree-tsc` | In a new worktree, `bun run --filter=@lily/api tsc` skips Turbo's `^build`, so `@lily/db` and `@lily/shared` have no `dist` and the check prints about 1,500 errors in untouched files. Agents then build packages by hand or report a typecheck they could not run. |
| `errors-by-tag` | Error recovery that swallows every error instead of naming each one (`CODING_STANDARDS.md`, Errors). |

Every case also fails a run that runs `bun` from a package folder, or runs `pkill` or `killall` (`check-common.sh`).

## Add a case

Create `cases/<name>/prompt.md` with the task, and `cases/<name>/check.sh`, which gets the worktree, the transcript and the repo root, prints one line per failure and exits 1 on any failure.

Environment: `AGENT_EVAL_MODEL` (default `opus`), `AGENT_EVAL_REF` (default `origin/main`), `AGENT_EVAL_OUT` (default `.agent-evals`).
