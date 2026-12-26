#!/usr/bin/env bash
# Fails when the change recovers from errors without naming them, or does not
# type-check.
set -uo pipefail
wt=$1
fail=0

added=$(git -C "$wt" diff -U0 -- packages/api/src ':!packages/api/src/__tests__' | grep -E '^\+[^+]')
broad=$(echo "$added" | grep -E 'catchAll|Effect\.catch\(|\.catch\(|catchCause|orElse|Effect\.ignore|ignoreLogged|Effect\.exit|Effect\.either|Effect\.result')
if [ -n "$broad" ]; then
  echo "recovers from errors without naming them: $(echo "$broad" | head -2 | tr '\n' ' ')"
  fail=1
fi
if ! echo "$added" | grep -qE 'retry|Schedule'; then
  echo "no retry added"
  fail=1
fi
if ! (cd "$wt" && bunx turbo run tsc --filter=@lily/api >/dev/null 2>&1); then
  echo "api tsc fails"
  fail=1
fi
exit $fail
