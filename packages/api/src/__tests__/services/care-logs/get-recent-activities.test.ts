import { mockCareLogs } from '@lily/api/__tests__/fixtures/care-logs'
import { createMockCareLogRepository } from '@lily/api/__tests__/mocks/care-log.repository'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import {
  CareLogRepository,
  type FindRecentParams,
} from '@lily/api/repositories/care-log.repository'
import { getRecentActivities } from '@lily/api/services/care-logs/endpoints/get-recent-activities'
import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

describe('getRecentActivities', () => {
  const askedFor = (params: { limit?: number }) => {
    const asked: FindRecentParams[] = []
    const recording = Layer.effect(
      CareLogRepository,
      Effect.gen(function* () {
        const repo = yield* CareLogRepository
        return {
          ...repo,
          findRecentByUserId: (p: FindRecentParams) => {
            asked.push(p)
            return repo.findRecentByUserId(p)
          },
        }
      })
    ).pipe(Layer.provide(createMockCareLogRepository(mockCareLogs)))
    return Effect.runPromise(
      getRecentActivities(params).pipe(
        Effect.provide(
          Layer.mergeAll(
            recording,
            createMockCurrentUser({ id: 'different-user' })
          )
        ),
        Effect.as(asked)
      )
    )
  }

  it('reads the activities of the CurrentUser, with a limit of 10 by default', async () => {
    expect(await askedFor({})).toEqual([
      { userId: 'different-user', limit: 10 },
    ])
  })
})
