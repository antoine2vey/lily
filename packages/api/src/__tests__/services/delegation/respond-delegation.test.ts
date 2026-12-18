import {
  mockDelegation1,
  mockDelegationPlants,
} from '@lily/api/__tests__/fixtures/delegations'
import { mockUser1, mockUser2 } from '@lily/api/__tests__/fixtures/users'
import { createInMemoryAbsence } from '@lily/api/__tests__/mocks/absence'
import { MockOutboxLive } from '@lily/api/__tests__/mocks/outbox'
import { createMockSqlClient } from '@lily/api/__tests__/mocks/sql-client'
import type { DelegationRow } from '@lily/api/repositories/delegation.repository'
import { CurrentUser } from '@lily/api/services/auth/middleware.types'
import { respondToDelegation } from '@lily/api/services/delegation/endpoints/respond-delegation'
import { DelegationNotAuthorizedError } from '@lily/shared'
import type { Notification } from '@lily/shared/notification'
import { failureOf } from '@lily/shared/testing'
import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

const caretakerCurrentUser = Layer.succeed(CurrentUser, {
  id: mockUser2.id,
  name: mockUser2.name,
  firstName: null,
  lastName: null,
  email: mockUser2.email,
  createdAt: new Date(),
  updatedAt: new Date(),
  role: 'user' as const,
  status: 'active' as const,
})

const ownerCurrentUser = Layer.succeed(CurrentUser, {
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

const pendingDelegation = {
  ...mockDelegation1,
  status: 'pending' as const,
}

const createLayer = (
  currentUser: Layer.Layer<CurrentUser>,
  delegations: DelegationRow[] = [{ ...pendingDelegation }]
) =>
  Layer.mergeAll(
    currentUser,
    createInMemoryAbsence(
      {
        delegations,
        users: [mockUser1, mockUser2],
        plantDetails: mockDelegationPlants,
      },
      { notifications }
    ).layer,
    createMockSqlClient(),
    MockOutboxLive
  )

describe('respondToDelegation', () => {
  it('should fail with DelegationNotAuthorizedError when not the caretaker', async () => {
    const layer = createLayer(ownerCurrentUser)

    const result = await Effect.runPromiseExit(
      respondToDelegation(pendingDelegation.id, { accept: true }).pipe(
        Effect.provide(layer)
      )
    )

    expect(failureOf(result)).toBeInstanceOf(DelegationNotAuthorizedError)
  })

  it('should create delegation_accepted notification for owner on accept', async () => {
    notifications.length = 0
    const layer = createLayer(caretakerCurrentUser)

    await Effect.runPromise(
      respondToDelegation(pendingDelegation.id, { accept: true }).pipe(
        Effect.provide(layer)
      )
    )

    expect(notifications).toHaveLength(1)
    expect(notifications[0]).toMatchObject({
      userId: mockUser1.id,
      type: 'delegation_accepted',
      status: 'queued',
      metadata: { delegationId: pendingDelegation.id },
      params: { senderName: mockUser2.name },
    })
  })

  it('should create delegation_rejected notification for owner on reject', async () => {
    notifications.length = 0
    const layer = createLayer(caretakerCurrentUser)

    await Effect.runPromise(
      respondToDelegation(pendingDelegation.id, { accept: false }).pipe(
        Effect.provide(layer)
      )
    )

    expect(notifications).toHaveLength(1)
    expect(notifications[0]).toMatchObject({
      userId: mockUser1.id,
      type: 'delegation_rejected',
      status: 'queued',
      metadata: { delegationId: pendingDelegation.id },
      params: { senderName: mockUser2.name },
    })
  })
})
