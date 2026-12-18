#!/usr/bin/env bash
# Checks every Quint model against the verdict written beside it below, then
# runs each module's scenario tests. The model of today's code must hold its
# invariant. The model of a past bug, or of today's code without an assumption
# the passing model leans on, must break it, so a model that stops catching
# its incident fails here. So does a module missing from the list.
# `quint run` samples traces and proves nothing: "holds" means no violation
# in SAMPLES seeded traces of STEPS steps. A gap too deep to sample is listed
# as "scenarios": a named run in its module ends in the violation.
# The Rust backend needs no Java.
# A seeded `quint run` uses one thread, whatever --n-threads says, so the
# checks run JOBS at a time, one per processor by default.
# The evaluator draws from a counter that starts at the seed. A seed close to
# another one can replay its traces: seeds 0x1, 0x11 and 0xff all find the
# violation of la_cooldown10h in the same trace. To sample other traces, move
# the seed by more than the draws of one run.
# SHARD=k/n runs the kth of n shares of the checks, so CI spreads them over
# runners. A check is the run of one line, or the scenario tests of one module.
# A run that must hold samples every trace, so it weighs about ten of the
# other checks, and more with more invariants. The heaviest check goes first,
# each to the share that weighs least so far.
# Usage: [JOBS=n] [SHARD=k/n] scripts/check-models.sh [file.qnt]
set -euo pipefail

cd "$(dirname "$0")/.."

source scripts/quint.env
STEPS=30
SAMPLES=30000
SEED=0x11
JOBS=${JOBS:-$(getconf _NPROCESSORS_ONLN)}
if ! [[ "$JOBS" =~ ^[1-9][0-9]*$ ]]; then
	echo "JOBS must be a positive number (got '$JOBS')." >&2
	exit 2
fi
SHARD=${SHARD:-1/1}
if ! [[ "$SHARD" =~ ^([1-9][0-9]*)/([1-9][0-9]*)$ ]] || ((BASH_REMATCH[1] > BASH_REMATCH[2])); then
	echo "SHARD must be k/n with 1 <= k <= n (got '$SHARD')." >&2
	exit 2
fi
shard_index=$((BASH_REMATCH[1] - 1))
shard_count=${BASH_REMATCH[2]}

# file module invariants verdict # why
MODELS='
packages/api/models/la-start.qnt la_current noDuplicateCard,oneCardOnScreen holds
packages/api/models/la-start.qnt la_no_guard noDuplicateCard breaks # 258941ed
packages/api/models/la-start.qnt la_cooldown15 noDuplicateCard breaks # c474de2e
packages/api/models/la-start.qnt la_check_then_send noDuplicateCard breaks # before 82
packages/api/models/la-start.qnt la_hard_cap_12h noDuplicateCard,oneCardOnScreen holds
packages/api/models/la-start.qnt la_soft_ttl_10h - scenarios # before 454, soft TTL under the life of a card
packages/api/models/la-start.qnt la_cooldown10h noDuplicateCard breaks # before 367, gap 1
packages/api/models/la-start.qnt la_confirm_mid_batch noDuplicateCard holds
packages/api/models/la-start.qnt la_confirm_any_post noDuplicateCard breaks # before 367, gap 2
packages/api/models/la-start.qnt la_lost_post - scenarios
packages/api/models/la-start.qnt la_row_to_last_post - scenarios # before 536, the card of the first start posts last and takes the update row from the card of the confirmed start
packages/api/models/la-start.qnt la_lost_post_any_post - scenarios # before 367, gap 2
packages/api/models/la-start.qnt la_end_first oneCardOnScreen breaks # before 367, gap 3
packages/api/models/la-start.qnt la_end_delivered noDuplicateCard,oneCardOnScreen holds
packages/api/models/la-start.qnt la_stale_started_at - scenarios # 367 gap 4, createActivity before its fix
packages/api/models/la-start.qnt la_rotated_token - scenarios
packages/api/models/la-start.qnt la_end_by_card_token - scenarios # before 525, a rejected token misses a newer card and ends a newer start token
packages/api/models/la-start.qnt la_end_by_activity - scenarios # before 519, a rejected token ends the row of a card that posted a newer one
packages/api/models/la-start.qnt la_keep_rejected_claim - scenarios # before 530, a start APNs rejected holds its device for the cooldown
packages/api/models/la-start.qnt la_swipe_unreported - scenarios # before 534, the row of a card the user swiped away blocks the next card
packages/api/models/la-start.qnt la_screen_read_before_ask - scenarios # the app reads the screen before it asks the server, and ends a card that started in between
packages/api/models/usage-reservation.qnt usage_current neverOverLimit,repliesWithinPlan,noChargeWithoutReply,noUnitTakenByAnotherRefund,settledExactlyOnce,refusedTurnStoresNothing holds
packages/api/models/usage-reservation.qnt usage_check_then_count neverOverLimit breaks # before 80
packages/api/models/usage-reservation.qnt usage_check_then_count noChargeWithoutReply breaks # before 80
packages/api/models/usage-reservation.qnt usage_refund_current_month noChargeWithoutReply breaks # before 158
packages/api/models/usage-reservation.qnt usage_refund_current_month noUnitTakenByAnotherRefund breaks # before 158
packages/api/models/usage-reservation.qnt usage_shutdown_drops noChargeWithoutReply breaks # before 601e6752
packages/api/models/usage-reservation.qnt usage_stores_refused refusedTurnStoresNothing breaks # before 148
packages/api/models/usage-reservation.qnt usage_unmetered repliesWithinPlan breaks # before 147
packages/api/models/usage-reservation.qnt usage_hard_kill noChargeWithoutReply holds
packages/api/models/usage-reservation.qnt usage_release_fails noChargeWithoutReply holds
packages/api/models/usage-reservation.qnt usage_late_refund_lost noChargeWithoutReply holds
packages/api/models/usage-reservation.qnt usage_slow_turn neverOverLimit,repliesWithinPlan,noChargeWithoutReply,noUnitTakenByAnotherRefund,settledExactlyOnce,refusedTurnStoresNothing holds
packages/api/models/usage-reservation.qnt usage_no_sweep noChargeWithoutReply breaks # before 372
packages/api/models/queue-claims.qnt queue_current unackedDeliveryStaysInRedis,pushedAtMostOnce,deadLetteredOnce,alertedOnce,alertOnlyAfterDeadLetter,failedRowHasItsHoldersDeadLetter,failedRowIsReported holds
packages/api/models/queue-claims.qnt queue_quiet_consumer unackedDeliveryStaysInRedis,pushedAtMostOnce,deadLetteredOnce,alertedOnce,failedRowIsReported holds # 379 gap 1
packages/api/models/queue-claims.qnt queue_lost_after_push pushedAtMostOnce,deadLetteredOnce,alertedOnce,failedRowIsReported holds # 379 gap 2
packages/api/models/queue-claims.qnt queue_lost_after_dead_letter deadLetteredOnce,alertedOnce,failedRowIsReported holds # 379 gap 3
packages/api/models/queue-claims.qnt queue_slow_discard deadLetteredOnce,alertedOnce holds # 379 gap 4
packages/api/models/queue-claims.qnt queue_lost_after_alert alertedOnce breaks # an alert is at least once
packages/api/models/queue-claims.qnt queue_lost_after_alert pushedAtMostOnce,deadLetteredOnce,alertOnlyAfterDeadLetter,failedRowIsReported holds
packages/api/models/queue-claims.qnt queue_message_row_claim - scenarios # 379 gap 1, the push stamp without the claim of the dequeue
packages/api/models/queue-claims.qnt queue_before_379 pushedAtMostOnce breaks # before the fix of 379, gaps 1 and 2
packages/api/models/queue-claims.qnt queue_before_379 deadLetteredOnce breaks # before the fix of 379, gaps 3 and 4
packages/api/models/queue-claims.qnt queue_before_379 alertedOnce breaks # before the fix of 379, gaps 3 and 4
packages/api/models/queue-claims.qnt queue_before_379 failedRowIsReported breaks # before the fix of 379, gap 3
packages/api/models/queue-claims.qnt queue_before_82 pushedAtMostOnce breaks # before 82
packages/api/models/queue-claims.qnt queue_read_then_mark pushedAtMostOnce breaks # before 82, the scheduler half alone
packages/api/models/queue-claims.qnt queue_no_delivery_claim pushedAtMostOnce breaks # before 82, the worker half alone
packages/api/models/queue-claims.qnt queue_raw_claim unackedDeliveryStaysInRedis breaks # before 4db6c557
packages/api/models/queue-claims.qnt queue_raw_claim pushedAtMostOnce breaks # before 4db6c557
packages/api/models/queue-claims.qnt queue_retry_requeues_copy pushedAtMostOnce breaks # before ab6b769b
packages/api/models/queue-claims.qnt queue_retry_requeues_copy - scenarios # before ab6b769b, failedRowHasItsHoldersDeadLetter
packages/api/models/queue-claims.qnt queue_dead_letter_after_commit failedRowIsReported breaks # before a2f553f7
packages/api/models/queue-claims.qnt queue_alert_first alertedOnce breaks # before 2717607b
packages/api/models/queue-claims.qnt queue_alert_first alertOnlyAfterDeadLetter breaks # before 2717607b
'

quint=$(npx -y -p "@informalsystems/quint@$QUINT_VERSION" -c 'command -v quint') || quint=
wanted=$(node -p 'require(process.argv[1]).QUINT_EVALUATOR_VERSION' \
	"$(dirname "$quint")/../@informalsystems/quint/dist/src/rust/binaryManager.js") || wanted=
if ! [[ "$wanted" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
	echo "Could not read which evaluator Quint $QUINT_VERSION runs (got '$wanted')." >&2
	exit 2
fi
if [ "$wanted" != "$QUINT_EVALUATOR_VERSION" ]; then
	echo "Quint $QUINT_VERSION runs evaluator $wanted, but scripts/quint.env pins $QUINT_EVALUATOR_VERSION. Set QUINT_EVALUATOR_VERSION=$wanted so CI caches the evaluator Quint runs." >&2
	exit 2
fi

check_verdict() {
	local file=$1 module=$2 invariants=$3 verdict=$4 out got
	out=$("$quint" run "$file" --main="$module" --invariants ${invariants//,/ } \
		--max-steps=$STEPS --max-samples=$SAMPLES --seed=$SEED --backend=rust 2>&1) || true
	if grep -qF '[ok] No violation found' <<<"$out"; then
		got=holds
	elif grep -qF '[violation]' <<<"$out" && grep -qF '[State 1]' <<<"$out"; then
		got=breaks
	elif grep -qF '[violation]' <<<"$out"; then
		got='breaks in its first state'
	else
		got=errored
	fi
	if [ "$got" = "$verdict" ]; then
		echo "ok   $module $verdict $invariants (${SECONDS}s)"
	else
		echo "FAIL $module $got $invariants, expected $verdict"
		tail -n 40 <<<"$out"
		return 1
	fi
}

check_scenarios() {
	local file=$1 module=$2 out status
	out=$("$quint" test "$file" --main="$module" 2>&1) && status=0 || status=$?
	if [ "$status" -ne 0 ] || ! grep -qE '^ +[0-9]+ passing' <<<"$out" || grep -qE '^ +[0-9]+ failed' <<<"$out"; then
		echo "FAIL $module scenario tests"
		tail -n 40 <<<"$out"
		return 1
	fi
	echo "ok   $module $(grep -cE '^ +ok ' <<<"$out") scenario test(s) (${SECONDS}s)"
}

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkfifo "$tmp/slots"
exec 3<>"$tmp/slots"
for ((slot = 0; slot < JOBS; slot++)); do echo >&3; done

pids=()
started=0
printed=0
fails=0

start() {
	read -r -u 3
	(
		SECONDS=0
		status=0
		"$@" >"$tmp/$started.out" 2>&1 || status=$?
		touch "$tmp/$started.done"
		echo >&3
		exit "$status"
	) </dev/null &
	pids[started]=$!
	started=$((started + 1))
	# Quint downloads a missing evaluator on its first run, and two downloads
	# at once would write the same files. So that run finishes alone.
	[ -x "${QUINT_HOME:-$HOME/.quint}/rust-evaluator-$QUINT_EVALUATOR_VERSION/quint_evaluator" ] || print_next
	print_finished
}

# Prints the reports in the order the checks started, each as soon as every check before it is done.
print_finished() {
	while [ "$printed" -lt "$started" ] && [ -e "$tmp/$printed.done" ]; do
		print_next
	done
}

print_next() {
	wait "${pids[printed]}" || fails=$((fails + 1))
	cat "$tmp/$printed.out"
	printed=$((printed + 1))
}

only=${1:-}
ran=0

tested=' '
checks=''
count=0

while read -r file module invariants verdict _; do
	[ -n "$file" ] || continue
	[ -z "$only" ] || [ "$only" = "$file" ] || continue
	ran=$((ran + 1))
	if [ "$verdict" != scenarios ]; then
		weight=1
		if [ "$verdict" = holds ]; then
			commas=${invariants//[^,]/}
			weight=$((9 + ${#commas}))
		fi
		checks+="$weight $count check_verdict $file $module $invariants $verdict"$'\n'
		count=$((count + 1))
	fi

	case "$tested" in *" $file:$module "*) continue ;; esac
	tested="$tested$file:$module "
	checks+="1 $count check_scenarios $file $module"$'\n'
	count=$((count + 1))
done <<<"$MODELS"

weights=()
for ((shard = 0; shard < shard_count; shard++)); do weights[shard]=0; done
while read -r weight _ check; do
	[ -n "$weight" ] || continue
	least=0
	for ((shard = 1; shard < shard_count; shard++)); do
		if ((weights[shard] < weights[least])); then least=$shard; fi
	done
	weights[least]=$((weights[least] + weight))
	[ "$least" -ne "$shard_index" ] || start $check
done < <(sort -k1,1nr -k2,2n <<<"$checks")
while [ "$printed" -lt "$started" ]; do
	print_next
done

while read -r file; do
	[ -z "$only" ] || [ "$only" = "$file" ] || continue
	while read -r module; do
		grep -qE "^ *import $module\\(" "$file" && continue
		case "$tested" in *" $file:$module "*) continue ;; esac
		echo "FAIL $module in $file is not in the list in scripts/check-models.sh"
		fails=$((fails + 1))
	done < <(sed -nE 's/^module ([A-Za-z0-9_]+).*/\1/p' "$file")
done < <(git ls-files '*.qnt')

if [ "$ran" -eq 0 ]; then
	echo "No model matches ${only:-the list}."
	exit 2
fi
if [ "$fails" -gt 0 ]; then
	echo "$fails model check(s) failed."
	exit 1
fi
echo "Every model gave its expected verdict."
