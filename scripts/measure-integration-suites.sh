#!/usr/bin/env bash
# usage: scripts/measure-integration-suites.sh <ci-run-id>
#
# Rewrites packages/api/src/__tests__/integration/durations.ts from the
# integration jobs of a CI run, so vitest.integration.config.ts keeps giving
# each shard the same share of the time. Run it when one shard has drifted
# well past the others. A suite the file does not name still runs: it counts
# as one second.
set -euo pipefail

run="${1:?usage: $0 <ci-run-id>}"
out="$(cd "$(dirname "$0")/.." && pwd)/packages/api/src/__tests__/integration/durations.ts"

measured=$(gh run view "$run" --log |
  perl -ne '
    next unless /^Integration tests/;
    s/(?:\e|\^\[)\[[0-9;]*m//g;
    print "  \x27$1\x27: $2,\n" if m{✓ src/__tests__/integration/(\S+\.test\.ts) \(\d+ tests?(?: \| \d+ skipped)?\)\s*(\d+)\s*ms};
  ' | LC_ALL=C sort)

if [ -z "$measured" ]; then
  echo "run $run has no passed integration suite in its logs" >&2
  exit 1
fi

{
  echo "// Written by scripts/measure-integration-suites.sh from CI run $run."
  echo '// Milliseconds the cases of each suite took.'
  echo 'export const MEASURED_MS: Readonly<Record<string, number>> = {'
  echo "$measured"
  echo '}'
} > "$out"
echo "wrote $(echo "$measured" | wc -l | tr -d ' ') suites to $out"
