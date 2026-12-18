import { mockIngestJobs } from '@lily/api/__tests__/fixtures/knowledge'
import { createMockIngestJobRepository } from '@lily/api/__tests__/mocks/ingest-job.repository'
import { getIngestJob } from '@lily/api/services/knowledge-ingestion/endpoints/get-ingest-job'
import { failureOf } from '@lily/shared/testing'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

describe('getIngestJob', () => {
  it('should fail with IngestJobNotFoundError when not found', async () => {
    const exit = await Effect.runPromiseExit(
      getIngestJob('non-existent').pipe(
        Effect.provide(
          createMockIngestJobRepository({ jobs: [...mockIngestJobs] })
        )
      )
    )

    expect(failureOf(exit)._tag).toBe('IngestJobNotFoundError')
  })
})
