import { Context, type Duration, Effect, Layer, Queue } from 'effect'

/**
 * Lets the code that queues work cut a worker's idle wait short, so the
 * worker picks the work up at once instead of on its next poll.
 *
 * `wake` never blocks, and wakes do not stack: a wake sent while the worker
 * is busy makes its next `sleep` return at once, and any number of wakes in
 * between count as one. The worker's own interval still runs, so work queued
 * without a wake (a lease that expired, another process) waits one interval
 * at most.
 */
export interface Wakeup {
  readonly wake: Effect.Effect<void>
  readonly sleep: (interval: Duration.Input) => Effect.Effect<void>
}

export const makeWakeup: Effect.Effect<Wakeup> = Effect.map(
  Queue.dropping<void>(1),
  (pending) => ({
    wake: Effect.asVoid(Queue.offer(pending, undefined)),
    sleep: (interval) =>
      Queue.take(pending).pipe(
        Effect.timeoutOrElse({ duration: interval, orElse: () => Effect.void })
      ),
  })
)

/** One `Wakeup` per worker that `createDrainableScheduler` runs with one. */
export class WorkerWakeups extends Context.Service<WorkerWakeups>()(
  'WorkerWakeups',
  {
    make: Effect.all({
      chatFollowUps: makeWakeup,
      ingestJobs: makeWakeup,
    }),
  }
) {
  static readonly layer = Layer.effect(this, this.make)
}
