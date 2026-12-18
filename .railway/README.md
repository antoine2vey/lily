# Railway configuration

This project defines its Railway infrastructure in code.

## Lily specifics

- The CLI is pinned as a root devDependency (`@railway/cli`). Always call it as
  `./node_modules/.bin/railway`, never via `bunx` or `bun run`. `railway/iac`
  checks the CLI version by running `$_`, and under Bun that resolves to the
  bun binary, so the check fails.
- Pull requests that touch `.railway/` get a plan comment from
  `.github/workflows/railway-config.yml`. The plan job pins that plan as an
  artifact of the pull request's head commit. When the pull request merges,
  the apply job applies exactly the pinned plan, not a new one. If the
  environment or `.railway/` changed since the plan, the apply job fails, and
  the pull request needs a fresh plan. A destructive change (deleting a
  service, a volume or a variable) also fails the apply job on purpose. Apply
  it by hand after reviewing the plan.
- `variables: { managed: true }` in `railway.ts` makes the file own every
  variable on its services. A variable that exists in Railway but not in the
  file is planned as a deletion, which is destructive. When you add a
  variable in the dashboard, declare it in the file too, a secret as
  `preserve()`.
- Secret values never live here: every secret is `preserve()`. Set or rotate
  them in the Railway dashboard.
- Postgres is pinned with `database(...)` to `postgres-ssl:17`. The
  `postgres()` helper defaults to v18, which can't boot the v17 data
  directory. Railway runs that stock image and redeploys Postgres when the
  `:17` tag moves to a new digest, between 02:00 and 05:00 UTC. A redeploy
  restarts the database. `packages/db/CLAUDE.md` says what to do when the
  nightly Time zones workflow finds a new image that rejects a zone.
- Check for drift: `./node_modules/.bin/railway config plan --detailed-exit-code`
  (exit 0 = in sync, 2 = pending changes).

## Commands

Run each one from the repository root.

| Command | What it does |
| --- | --- |
| `./node_modules/.bin/railway config plan` | Previews what Railway would change. It changes nothing. |
| `./node_modules/.bin/railway config apply` | Shows the plan and asks before applying it. |
| `./node_modules/.bin/railway config pull` | Imports the live project into code, with secrets as `preserve()`. |

A destructive change in a non-interactive or agent session needs `./node_modules/.bin/railway config apply --confirm-destructive`, after a human has reviewed the plan.

Keep one `.railway/railway.ts` for the whole project. Railway's named partials exist for separate repos and are not used here.
