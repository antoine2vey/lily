import { HELD_NOTHING, type Held } from '@lily/api/kernel/ladder'
import { Outbox, type OutboxTopic } from '@lily/api/kernel/outbox'
import type {
  ErrorOf,
  RefusalMapper,
  RefusalTable,
} from '@lily/api/kernel/refusals'
import {
  Array,
  absurd,
  Cause,
  Context,
  Duration,
  Effect,
  Exit,
  identity,
  Option,
  Random,
  Ref,
  type Result,
  type Schema,
  Tracer,
} from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { isSqlError, type SqlError } from 'effect/sql/SqlError'

export interface Decision<W, E, A, N = never> {
  readonly writes: ReadonlyArray<W>
  readonly events: ReadonlyArray<E>
  /** What the command owes its users, recorded with the writes. */
  readonly notices: ReadonlyArray<N>
  readonly outcome: A
}

export const decision = <W, E, A, N = never>(
  outcome: A,
  writes: ReadonlyArray<W> = [],
  events: ReadonlyArray<E> = [],
  notices: ReadonlyArray<N> = []
): Decision<W, E, A, N> => ({ writes, events, notices, outcome })

/**
 * The open transaction of the caller. An operation requires it when a lock it
 * takes or a row it writes is only right while that transaction is still open
 * after the operation returns. Only `transact` and `transactQuietly` provide
 * it, so such an operation does not compile outside one of them.
 */
export class Transaction extends Context.Service<
  Transaction,
  {
    /**
     * Runs `effect` once the outermost transaction has committed, with the
     * services of the fiber that registered it. It is dropped when this
     * transaction, or one around it, rolls back.
     */
    readonly afterCommit: <R>(
      effect: Effect.Effect<void, never, R>
    ) => Effect.Effect<void, never, R>
    /**
     * The locks of the outermost transaction. A savepoint shares them and
     * puts them back as it found them when it rolls back, as Postgres does.
     * None when no database transaction is open behind this service.
     */
    readonly held: Option.Option<Ref.Ref<Held>>
  }
>()('kernel/Transaction') {}

export interface Notices<N, Recorded, R = never> {
  /** Records one notice in the transaction of the command. */
  readonly record: (notice: N) => Effect.Effect<Recorded, SqlError, R>
  /** Sends what was recorded. Runs once the outermost transaction commits. */
  readonly dispatch: (recorded: ReadonlyArray<Recorded>) => Effect.Effect<void>
}

/** For a context whose decisions owe no notice. */
export const noNotices: Notices<never, never> = {
  record: absurd,
  dispatch: () => Effect.void,
}

export interface CommandSpec<Agg, W, E, A, N, Recorded, Refusal, R> {
  readonly topic: OutboxTopic<E>
  /** Reads current state and takes the locks the command needs. */
  readonly load: Effect.Effect<Agg, SqlError, R>
  readonly decide: (
    aggregate: Agg
  ) => Result.Result<Decision<W, E, A, N>, Refusal>
  readonly apply: (writes: ReadonlyArray<W>) => Effect.Effect<void, SqlError, R>
  readonly notices: Notices<N, Recorded, R>
}

/**
 * Load, decide, apply, the outbox append and the notices, with no transaction
 * of its own. For a command that must put more in the transaction than its
 * own writes: a failure after this body rolls the writes, the events and the
 * notices back with it, and nothing is dispatched.
 */
export const commandBody = <Agg, W, E, A, N, Recorded, Refusal, R>(
  spec: CommandSpec<Agg, W, E, A, N, Recorded, Refusal, R>
): Effect.Effect<
  A,
  Refusal | SqlError | Schema.SchemaError,
  R | Outbox | Transaction
> =>
  Effect.gen(function* () {
    const outbox = yield* Outbox
    const transaction = yield* Transaction
    const aggregate = yield* spec.load
    const decided = yield* Effect.fromResult(spec.decide(aggregate))
    yield* spec.apply(decided.writes)
    yield* outbox.append(spec.topic, decided.events)
    const recorded = yield* Effect.forEach(decided.notices, spec.notices.record)
    yield* transaction.afterCommit(spec.notices.dispatch(recorded))
    return decided.outcome
  })

/**
 * What an after-commit effect keeps of the fiber that registered it: every
 * service but those of the transaction. Its connection is back in the pool,
 * where another request may hold it, its `Transaction` registers into a list
 * already run, and its span has ended.
 */
const afterTheTransaction =
  (sql: SqlClient.SqlClient) =>
  <R>(registeredIn: Context.Context<R>) =>
    // No after-commit effect requires the omitted services, so the context
    // still covers R. One that requires `Transaction` dies when it runs.
    Context.omit(
      sql.transactionService,
      Transaction,
      Tracer.ParentSpan
    )(registeredIn) as Context.Context<R>

const DEADLOCK_RERUNS = 2
const DEADLOCK_PAUSE = Duration.millis(50)

/**
 * Postgres breaks a deadlock by ending one of its transactions with SQLSTATE
 * 40P01, which the client reports as this reason.
 */
const isDeadlock = (error: unknown) =>
  isSqlError(error) && error.reason._tag === 'DeadlockError'

/**
 * Whether a deadlock ended the transaction, as its failure or as a defect: a
 * context command nested in it dies of its `SqlError`.
 */
const endedByADeadlock = <A, E>(exit: Exit.Exit<A, E>) =>
  Exit.isFailure(exit) &&
  Array.some(
    exit.cause.reasons,
    (reason) =>
      (Cause.isFailReason(reason) && isDeadlock(reason.error)) ||
      (Cause.isDieReason(reason) && isDeadlock(reason.defect))
  )

/**
 * Runs `transaction` again, from its first statement, when Postgres ended it
 * to break a deadlock: `DEADLOCK_RERUNS` times at most, after a pause that
 * grows and varies, so two victims do not meet again at once. The last run
 * ends as it ended, failure or defect. The count goes on the span around the
 * transaction as `db.deadlock.reruns`.
 */
const rerunningDeadlocks = <A, E, R>(
  transaction: Effect.Effect<A, E, R>,
  rerun = 1
): Effect.Effect<A, E, R> =>
  Effect.flatMap(Effect.exit(transaction), (exit) =>
    rerun <= DEADLOCK_RERUNS && endedByADeadlock(exit)
      ? Effect.gen(function* () {
          yield* Effect.annotateCurrentSpan('db.deadlock.reruns', rerun)
          yield* Effect.logWarning('Transaction deadlocked, running it again', {
            rerun,
          })
          const jitter = yield* Random.nextBetween(1, 2)
          yield* Effect.sleep(Duration.times(DEADLOCK_PAUSE, rerun * jitter))
          return yield* rerunningDeadlocks(transaction, rerun + 1)
        })
      : exit
  )

/**
 * One transaction (a savepoint when the caller already holds one) with no
 * relay wake, for a body that appends nothing to the outbox. What the body
 * registered with `afterCommit` runs here when this is the outermost
 * transaction, and goes to the transaction around it otherwise.
 *
 * The outermost transaction runs again when Postgres ended it to break a
 * deadlock, so its body must be safe to repeat. Whatever it does outside
 * the database either goes through `afterCommit`, which a rolled back run
 * drops, or is a read or a delete that a second run repeats without harm.
 * A savepoint is not run again: the transaction around it is over.
 *
 * Only a run that rolled back runs again. The effects registered with
 * `afterCommit` run once, after the commit, and a deadlock one of them dies
 * of reaches the caller.
 */
export const transactQuietly = <A, E, R>(
  body: Effect.Effect<A, E, R>
): Effect.Effect<
  A,
  E | SqlError,
  Exclude<R, Transaction> | SqlClient.SqlClient
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const around = yield* Effect.serviceOption(Transaction)
    const onTheClient = yield* Effect.serviceOption(sql.transactionService)
    const once = oneRun(sql, around, body)
    const [result, registered] = yield* Option.isNone(around) &&
    Option.isNone(onTheClient)
      ? rerunningDeadlocks(once)
      : once
    yield* Option.match(around, {
      onNone: () => Effect.forEach(registered, identity, { discard: true }),
      onSome: (outer) =>
        Effect.forEach(registered, outer.afterCommit, { discard: true }),
    })
    return result
  })

/**
 * One run of the body in a transaction, to its commit or its rollback. A run
 * that commits answers what the body registered with `afterCommit`, and a
 * run that rolls back drops it.
 */
const oneRun = <A, E, R>(
  sql: SqlClient.SqlClient,
  around: Option.Option<Transaction['Service']>,
  body: Effect.Effect<A, E, R>
): Effect.Effect<
  readonly [A, ReadonlyArray<Effect.Effect<void>>],
  E | SqlError,
  Exclude<R, Transaction>
> =>
  Effect.gen(function* () {
    const registered = yield* Ref.make<ReadonlyArray<Effect.Effect<void>>>([])
    const held = yield* Option.match(
      Option.flatMap(around, (outer) => outer.held),
      { onNone: () => Ref.make(HELD_NOTHING), onSome: Effect.succeed }
    )
    const atEntry = yield* Ref.get(held)
    const result = yield* sql
      .withTransaction(
        Effect.provideService(
          body,
          Transaction,
          Transaction.of({
            afterCommit: (effect) =>
              Effect.flatMap(Effect.context(), (registeredIn) =>
                Ref.update(
                  registered,
                  Array.append(
                    Effect.provide(
                      effect,
                      afterTheTransaction(sql)(registeredIn)
                    )
                  )
                )
              ),
            held: Option.some(held),
          })
        )
      )
      .pipe(Effect.onError(() => Ref.set(held, atEntry)))
    return [result, yield* Ref.get(registered)] as const
  })

/**
 * One transaction (a savepoint when the caller already holds one), then a
 * relay wake. A nested call wakes before the outer commit and the relay finds
 * nothing yet; the outermost call wakes again once the rows are visible, so
 * whoever opens the outermost transaction around an append should use this.
 */
export const transact = <A, E, R>(
  body: Effect.Effect<A, E, R>
): Effect.Effect<
  A,
  E | SqlError,
  Exclude<R, Transaction> | SqlClient.SqlClient | Outbox
> =>
  Effect.gen(function* () {
    const outbox = yield* Outbox
    const result = yield* transactQuietly(body)
    yield* outbox.wake
    return result
  })

/**
 * The two ways a context runs its commands, built once from what every
 * command of the context shares.
 *
 * ```typescript
 * const { run, body } = commandsOf(
 *   { topic: CanopyTopic, apply: store.apply, notices, asError },
 *   context
 * )
 * ```
 */
export const commandsOf = <
  W,
  E,
  N,
  Recorded,
  Refusal extends { readonly _tag: string },
  M extends RefusalTable<Refusal>,
>(
  config: {
    readonly topic: OutboxTopic<E>
    readonly apply: (
      writes: ReadonlyArray<W>
    ) => Effect.Effect<void, SqlError, Transaction>
    readonly notices: Notices<N, Recorded, Transaction>
    readonly asError: RefusalMapper<Refusal, M>
  },
  context: Context.Context<Outbox | SqlClient.SqlClient>
) => {
  const services = Context.pick(Outbox, SqlClient.SqlClient)(context)
  /**
   * One command in the transaction of its caller, for a caller that puts
   * more in that transaction. Fails with the refusal itself, and keeps
   * `SqlError` for the caller to handle.
   */
  const body = <Agg, A, F extends Refusal>(
    load: Effect.Effect<Agg, SqlError, Transaction>,
    decide: (aggregate: Agg) => Result.Result<Decision<W, E, A, N>, F>
  ): Effect.Effect<A, F | SqlError, Transaction> =>
    commandBody({
      topic: config.topic,
      load,
      decide,
      apply: config.apply,
      notices: config.notices,
    }).pipe(
      Effect.catchTag('SchemaError', Effect.die),
      Effect.provide(services)
    )

  /**
   * One command in one transaction (a savepoint when the caller already
   * holds one), under the span `name`, `<context>.<command>`. A refusal
   * rolls back and is the only failure, answered as its error. A database
   * error is a defect.
   */
  const run = <Agg, A, F extends Refusal>(
    name: string,
    load: Effect.Effect<Agg, SqlError, Transaction>,
    decide: (aggregate: Agg) => Result.Result<Decision<W, E, A, N>, F>
  ): Effect.Effect<A, ErrorOf<Refusal, M, F>> =>
    transact(body(load, decide)).pipe(
      Effect.catchTag('SqlError', Effect.die),
      Effect.withSpan(name),
      Effect.mapError((refusal: F) => config.asError(refusal)),
      Effect.provide(services)
    )

  return { run, body }
}
