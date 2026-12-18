import { mockCareLogs } from '@lily/api/__tests__/fixtures/care-logs'
import { createMockCareLogRepository } from '@lily/api/__tests__/mocks/care-log.repository'
import { createMockEventBus } from '@lily/api/__tests__/mocks/event-bus'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { CurrentGrant, Grant } from '@lily/api/services/auth/middleware.types'
import { getCareLogs } from '@lily/api/services/care-logs/endpoints/get-care-logs'
import type { AppEvent } from '@lily/api/services/event-bus/types'
import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

describe('getCareLogs', () => {
  const createTestLayer = (
    grant: Grant = Grant.App(),
    publishedEvents: AppEvent[] = []
  ) =>
    Layer.mergeAll(
      createMockCareLogRepository(mockCareLogs),
      createMockEventBus({ publishedEvents }),
      createMockCurrentUser({ id: 'user-1' }),
      Layer.succeed(CurrentGrant, grant)
    )

  const eventsAfterReading = async (grant: Grant, page: number) => {
    const publishedEvents: AppEvent[] = []
    await Effect.runPromise(
      getCareLogs({ plantId: 'plant-1', page }).pipe(
        Effect.provide(createTestLayer(grant, publishedEvents))
      )
    )
    return publishedEvents
  }

  it('counts no history view when the app reads a later page', async () => {
    expect(await eventsAfterReading(Grant.App(), 2)).toEqual([])
  })

  it('counts no history view when a connection reads the first page', async () => {
    expect(
      await eventsAfterReading(
        Grant.Connection({ scopes: new Set(['plants:read']) }),
        1
      )
    ).toEqual([])
  })
})
