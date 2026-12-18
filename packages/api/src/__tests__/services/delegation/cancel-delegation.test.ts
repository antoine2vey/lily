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
import { cancelDelegation } from '@lily/api/services/delegation/endpoints/cancel-delegation'
import {
  DelegationNotAuthorizedError,
  DelegationNotFoundError,
} from '@lily/shared'
import type { Notification } from '@lily/shared/notification'
import { failureOf } from '@lily/shared/testing'
import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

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

const notifications: Notification[] = []

const OuterTransactionLive = Layer.merge(createMockSqlClient(), MockOutboxLive)

const inMemory = (delegations: DelegationRow[]) =>
  createInMemoryAbsence(
    {
      delegations,
      users: [mockUser1, mockUser2],
      plantDetails: mockDelegationPlants,
      delegationPlants: [
        { delegationId: mockDelegation1.id, plantId: 'plant-1' },
        { delegationId: mockDelegation1.id, plantId: 'plant-2' },
      ],
    },
    { notifications }
  )

const createLayer = (
  currentUser: Layer.Layer<CurrentUser>,
  delegations: DelegationRow[] = [
    { ...mockDelegation1, status: 'pending' as const },
  ]
) =>
  Layer.mergeAll(currentUser, inMemory(delegations).layer, OuterTransactionLive)

describe('cancelDelegation', () => {
  it('should fail when not the owner', async () => {
    const layer = createLayer(caretakerCurrentUser, [
      { ...mockDelegation1, status: 'pending' as const },
    ])

    const result = await Effect.runPromiseExit(
      cancelDelegation(mockDelegation1.id).pipe(Effect.provide(layer))
    )

    expect(failureOf(result)).toBeInstanceOf(DelegationNotAuthorizedError)
  })

  it('should fail when delegation not found', async () => {
    const layer = createLayer(ownerCurrentUser)

    const result = await Effect.runPromiseExit(
      cancelDelegation('non-existent').pipe(Effect.provide(layer))
    )

    expect(failureOf(result)).toBeInstanceOf(DelegationNotFoundError)
  })

  it('should create delegation_canceled notification for caretaker on cancel', async () => {
    notifications.length = 0
    const layer = createLayer(ownerCurrentUser, [
      { ...mockDelegation1, status: 'pending' as const },
    ])

    await Effect.runPromise(
      cancelDelegation(mockDelegation1.id).pipe(Effect.provide(layer))
    )

    expect(notifications).toHaveLength(1)
    expect(notifications[0]).toMatchObject({
      userId: mockUser2.id,
      type: 'delegation_canceled',
      params: { senderName: mockUser1.name },
    })
  })
})
