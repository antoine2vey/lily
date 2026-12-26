import type { Wakeup } from '@lily/api/services/helpers/worker-wakeups'
import { Cause, type Duration, Effect, Fiber, Option, type Scope } from 'effect'

/**
 * How long each shutdown phase waits for in-flight work. The HTTP server and
 * the schedulers drain in parallel (see `src/server.ts`), then `ChatTurns`
 * drains the turns still saving a reply. `drainingSeconds` on the API service
 * in `.railway/railway.ts` covers both phases.
 */
export const SHUTDOWN_DRAIN_DEADLINE: Duration.Input = '20 seconds'

/**
 * Lets `step` finish when the calling fiber is interrupted, waiting at most
 * `deadline` before interrupting the step too. The caller's interruption
 * still wins once the step settles, so a loop built from drained steps stops
 * starting new ones on shutdown.
 *
 * ```typescript
 * Effect.forever(processNextMessage.pipe(drainOnInterrupt('worker')))
 * ```
 */
export const drainOnInterrupt =
  (name: string, deadline: Duration.Input = SHUTDOWN_DRAIN_DEADLINE) =>
  <A, E, R>(step: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const fiber = yield* Effect.forkDetach(step, { startImmediately: true })
        return yield* restore(Fiber.join(fiber)).pipe(
          Effect.onInterrupt(() =>
            Effect.log(
              `[${name}] Shutting down, finishing the current step`
            ).pipe(
              Effect.andThen(Fiber.await(fiber)),
              Effect.timeoutOrElse({
                duration: deadline,
                orElse: () =>
                  Effect.logWarning(
                    `[${name}] Step still running after ${String(deadline)}, interrupting it`
                  ).pipe(Effect.andThen(Fiber.interrupt(fiber))),
              }),
              Effect.asVoid
            )
          )
        )
      })
    )

/**
 * Creates a standard polling scheduler that runs a task at a fixed interval.
 *
 * Features:
 * - Error isolation: wraps the task in `catchCause` so unhandled errors
 *   and defects are logged but never propagate (a scheduler can never crash
 *   the server).
 * - Optional startup run: if `runOnStartup` is true, the task runs once
 *   immediately (forked to not block Layer initialization).
 * - Fibers are forked into the caller's Scope (the scheduler Layer's), so they
 *   live as long as the server. A `forkChild` here would be interrupted as
 *   soon as the Layer finished building, and no scheduler would ever tick.
 * - Graceful shutdown: closing that Scope stops new ticks and lets an
 *   in-flight tick finish (see `drainOnInterrupt`).
 * - Span instrumentation: each poll cycle gets a named span.
 * - Consistent logging: logs scheduler start with interval info.
 *
 * Usage:
 * ```typescript
 * export const startRecapScheduler = createScheduler({
 *   name: 'recap-scheduler',
 *   interval: '1 hour',
 *   runOnStartup: true,
 *   task: sendRecaps,
 * })
 * ```
 *
 * The task should focus on business logic. It MAY handle specific errors
 * internally (e.g., logging skip reasons at INFO level), but any unhandled
 * errors will be caught and logged by the scheduler wrapper.
 */
export const createScheduler = <E, R>(config: {
  name: string
  interval: Duration.Input
  runOnStartup: boolean
  task: Effect.Effect<void, E, R>
}): Effect.Effect<void, never, R | Scope.Scope> => {
  const safeTask = config.task.pipe(
    Effect.catchCause((cause) =>
      Effect.logError(`[${config.name}] Unhandled error in poll cycle`, {
        cause: Cause.pretty(cause),
      })
    ),
    Effect.withSpan(`${config.name}.poll`),
    drainOnInterrupt(config.name)
  )

  return Effect.gen(function* () {
    if (config.runOnStartup) {
      yield* Effect.forkScoped(safeTask)
    }

    yield* Effect.forkScoped(
      Effect.forever(
        Effect.sleep(config.interval).pipe(Effect.andThen(safeTask))
      )
    )

    yield* Effect.log(`[${config.name}] Scheduler started`, {
      interval: String(config.interval),
      runOnStartup: config.runOnStartup,
    })
  })
}

/**
 * Like `createScheduler`, but the task returns a boolean indicating whether
 * there is likely more work to do.  When `true`, the next poll runs after a
 * short cooldown (1 s) instead of the full interval — draining backlogs as
 * fast as possible while still yielding to the event loop. The first poll
 * runs as soon as the scheduler starts.
 *
 * With a `wakeup`, the idle wait also ends when the code that queues the
 * work calls that wakeup's `wake` (see `src/services/helpers/worker-wakeups.ts`).
 * The interval then only bounds how late the worker sees work queued without
 * a wake.
 */
export const createDrainableScheduler = <E, R, RW = never>(config: {
  name: string
  interval: Duration.Input
  task: Effect.Effect<boolean, E, R>
  wakeup?: Effect.Effect<Wakeup, never, RW>
}): Effect.Effect<void, never, R | RW | Scope.Scope> => {
  const safeTask = config.task.pipe(
    Effect.catchCause((cause) => {
      const pretty = Cause.pretty(cause)
      return Effect.logError(`[${config.name}] Unhandled error in poll cycle`, {
        cause: pretty,
      }).pipe(Effect.as(false))
    }),
    Effect.withSpan(`${config.name}.poll`),
    drainOnInterrupt(config.name)
  )

  const drainCooldown = '1 second'
  const fullInterval = config.interval

  return Effect.gen(function* () {
    const wakeup = Option.fromNullishOr(config.wakeup)
    const idle = yield* Option.match(wakeup, {
      onNone: () => Effect.succeed(Effect.sleep),
      onSome: Effect.map(({ sleep }) => sleep),
    })

    yield* Effect.forkScoped(
      safeTask.pipe(
        Effect.flatMap((hasMore) =>
          hasMore ? Effect.sleep(drainCooldown) : idle(fullInterval)
        ),
        Effect.forever
      )
    )

    yield* Effect.log(`[${config.name}] Drainable scheduler started`, {
      interval: String(config.interval),
      drainCooldown,
      wakeable: Option.isSome(wakeup),
    })
  })
}
