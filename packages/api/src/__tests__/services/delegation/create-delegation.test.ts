import { mockDelegationPlants } from '@lily/api/__tests__/fixtures/delegations'
import { mockPlants } from '@lily/api/__tests__/fixtures/plants'
import { mockUser1, mockUser2 } from '@lily/api/__tests__/fixtures/users'
import { createInMemoryAbsence } from '@lily/api/__tests__/mocks/absence'
import { createMockLimitChecker } from '@lily/api/__tests__/mocks/limit-checker'
import { MockOutboxLive } from '@lily/api/__tests__/mocks/outbox'
import { createOutboxTimeline } from '@lily/api/__tests__/mocks/outbox-timeline'
import { createMockSqlClient } from '@lily/api/__tests__/mocks/sql-client'
import { CurrentUser } from '@lily/api/services/auth/middleware.types'
import { createDelegation } from '@lily/api/services/delegation/endpoints/create-delegation'
import { LimitExceededError } from '@lily/shared'
import { PlantNotAuthorizedError } from '@lily/shared/errors/plant'
import type { Notification } from '@lily/shared/notification'
import { failureOf } from '@lily/shared/testing'
import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

const futureStart = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
const futureEnd = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000)

const mockCurrentUser = Layer.succeed(CurrentUser, {
  id: mockUser1.id,
  name: mockUser1.name,
  firstName: null,
  lastName: null,
  email: mockUser1.email,
  createdAt: new Date(),
  updatedAt: new Date(),
  role: 'user' as const,
  status: 'active' as const,
})

const notifications: Notification[] = []

const validRequest = {
  caretakerId: mockUser2.id,
  plantIds: ['plant-1', 'plant-2'],
  startDate: futureStart.toISOString(),
  endDate: futureEnd.toISOString(),
  message: 'Please water my plants',
}

const createLayer = (options?: {
  delegationAccessDenied?: boolean | undefined
  timeline?: ReturnType<typeof createOutboxTimeline> | undefined
}) =>
  Layer.mergeAll(
    mockCurrentUser,
    createMockLimitChecker({
      delegationAccessDenied: options?.delegationAccessDenied,
    }),
    createInMemoryAbsence(
      {
        delegations: [],
        delegationPlants: [],
        users: [mockUser1, mockUser2],
        plants: mockPlants,
        plantDetails: mockDelegationPlants,
      },
      { notifications, timeline: options?.timeline }
    ).layer,
    options?.timeline?.sql ?? createMockSqlClient(),
    MockOutboxLive
  )

describe('createDelegation', () => {
  it('should create a delegation with valid data', async () => {
    const layer = createLayer()

    const result = await Effect.runPromise(
      createDelegation(validRequest).pipe(Effect.provide(layer))
    )

    expect(result).toBeDefined()
    expect(result.ownerId).toBe(mockUser1.id)
    expect(result.caretakerId).toBe(mockUser2.id)
    expect(result.status).toBe('pending')
    expect(result.message).toBe('Please water my plants')
  })

  it('should fail with LimitExceededError for free tier users', async () => {
    const layer = createLayer({ delegationAccessDenied: true })

    const result = await Effect.runPromiseExit(
      createDelegation(validRequest).pipe(Effect.provide(layer))
    )

    expect(failureOf(result)).toBeInstanceOf(LimitExceededError)
    expect((failureOf(result) as LimitExceededError).feature).toBe(
      'care_delegation'
    )
  })

  it('should create delegation_request notification for caretaker on creation', async () => {
    notifications.length = 0
    const timeline = createOutboxTimeline()
    const layer = createLayer({ timeline })

    const delegation = await Effect.runPromise(
      createDelegation(validRequest).pipe(Effect.provide(layer))
    )

    expect(notifications).toHaveLength(1)
    expect(notifications[0]).toMatchObject({
      userId: mockUser2.id,
      type: 'delegation_request',
      status: 'queued',
      params: { senderName: mockUser1.name },
    })
    expect(notifications[0]?.metadata).toEqual({
      delegationId: delegation.id,
    })
    expect(timeline.events).toEqual([
      'begin',
      `insert delegation_request ${mockUser2.id}`,
      'commit',
      `enqueue delegation_request ${mockUser2.id}`,
    ])
  })

  it('answers a caller whose account is gone like a caller who owns none of the plants', async () => {
    const result = await Effect.runPromiseExit(
      createDelegation(validRequest).pipe(
        Effect.provide(
          Layer.mergeAll(
            createLayer(),
            Layer.succeed(CurrentUser, {
              id: 'gone',
              name: null,
              firstName: null,
              lastName: null,
              email: 'gone@example.com',
              createdAt: new Date(),
              updatedAt: new Date(),
              role: 'user' as const,
              status: 'active' as const,
            })
          )
        )
      )
    )

    expect(failureOf(result)).toEqual(new PlantNotAuthorizedError())
  })

  it('answers a date it cannot read as a date error', async () => {
    const result = await Effect.runPromiseExit(
      createDelegation({ ...validRequest, startDate: 'next tuesday' }).pipe(
        Effect.provide(createLayer())
      )
    )

    expect(failureOf(result)).toMatchObject({
      _tag: 'DelegationDateError',
      message: 'Invalid date format',
    })
  })
})
