import { createMockIngestJobRepository } from '@lily/api/__tests__/mocks/ingest-job.repository'
import { WorkerWakeups } from '@lily/api/services/helpers/worker-wakeups'
import { createIngestJob } from '@lily/api/services/knowledge-ingestion/endpoints/create-ingest-job'
import { Effect, Fiber, Layer, Option } from 'effect'
import { describe, expect, it } from 'vitest'

describe('createIngestJob', () => {
  it('wakes the ingestion worker, so the job starts without waiting a poll', async () => {
    const woken = await Effect.runPromise(
      Effect.gen(function* () {
        const { ingestJobs } = yield* WorkerWakeups
        const worker = yield* Effect.forkChild(ingestJobs.sleep('1 hour'))
        yield* createIngestJob('reddit', { subreddit: 'houseplants' })
        return Option.isSome(
          yield* Effect.timeoutOption(Fiber.join(worker), '1 second')
        )
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            createMockIngestJobRepository({ jobs: [] }),
            WorkerWakeups.layer
          )
        )
      )
    )

    expect(woken).toBe(true)
  })
})
