import { mockCareLogs } from '@lily/api/__tests__/fixtures/care-logs'
import { createMockCareLogRepository } from '@lily/api/__tests__/mocks/care-log.repository'
import { getCareLog } from '@lily/api/services/care-logs/endpoints/get-care-log'
import { failureOf } from '@lily/shared/testing'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

describe('getCareLog', () => {
  it('should fail with CareLogNotFoundError when log not found', async () => {
    const result = await Effect.runPromiseExit(
      getCareLog('plant-1', 'non-existent').pipe(
        Effect.provide(createMockCareLogRepository(mockCareLogs))
      )
    )

    expect(failureOf(result)._tag).toBe('CareLogNotFoundError')
  })
})
