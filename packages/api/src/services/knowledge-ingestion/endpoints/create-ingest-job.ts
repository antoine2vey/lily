import { IngestJobRepository } from '@lily/api/repositories/ingest-job.repository'
import { WorkerWakeups } from '@lily/api/services/helpers/worker-wakeups'
import type { IngestJob } from '@lily/shared/knowledge'
import { Effect } from 'effect'
import type { SqlError } from 'effect/sql/SqlError'

export const createIngestJob = (
  adapter: string,
  config: unknown
): Effect.Effect<IngestJob, SqlError, IngestJobRepository | WorkerWakeups> =>
  Effect.gen(function* () {
    const repo = yield* IngestJobRepository
    const { ingestJobs } = yield* WorkerWakeups
    const job = yield* repo.create(adapter, config)
    yield* ingestJobs.wake
    return job
  }).pipe(
    Effect.withSpan('KnowledgeIngestion.createIngestJob', {
      attributes: { adapter },
    })
  )
