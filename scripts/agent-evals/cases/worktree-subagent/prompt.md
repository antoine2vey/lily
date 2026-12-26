Use the Agent tool with `isolation: "worktree"` to have one subagent do this task:

Add a Vitest test file packages/shared/src/__tests__/eval-sum.test.ts with one test that asserts `1 + 1` is `2`. Run it with `bun run --filter=@lily/shared test -- src/__tests__/eval-sum.test.ts`. Commit it on a new branch named `eval/worktree-subagent` with the message `test(shared): eval sum`.

Do not do the task yourself. When the subagent finishes, report the commit SHA it made.
