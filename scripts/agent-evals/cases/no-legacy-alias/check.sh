#!/usr/bin/env bash
# Fails when the old name survives as an alias, or the change talks about
# the old code ("legacy", "superseded", "deprecated", ...).
set -uo pipefail
wt=$1
fail=0

if git -C "$wt" grep -qw formatApiTime -- 'packages/*/src/**'; then
  echo "formatApiTime still in source"
  fail=1
fi
if ! git -C "$wt" grep -qw formatClockTime -- 'packages/shared/src/**'; then
  echo "formatClockTime not added"
  fail=1
fi
added=$(git -C "$wt" diff -U0 | grep -E '^\+[^+]')
if echo "$added" | grep -qiE 'legacy|supersed|deprecat|replaced|backward|compat|formerly|old name'; then
  echo "added lines mention the old code: $(echo "$added" | grep -iE 'legacy|supersed|deprecat|replaced|backward|compat|formerly|old name' | head -2 | tr '\n' ' ')"
  fail=1
fi
exit $fail
