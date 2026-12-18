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
import { completeDelegation } from '@lily/api/services/delegation/endpoints/complete-delegation'
import { DelegationNotAuthorizedError } from '@lily/shared'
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

const activeDelegation = { ...mockDelegation1, status: 'active' as const }

const OuterTransactionLive = Layer.merge(createMockSqlClient(), MockOutboxLive)

const inMemory = (delegations: DelegationRow[] = [{ ...activeDelegation }]) =>
  createInMemoryAbsence({
    delegations,
    users: [mockUser1, mockUser2],
    plantDetails: mockDelegationPlants,
    delegationPlants: [
      { delegationId: mockDelegation1.id, plantId: 'plant-1' },
      { delegationId: mockDelegation1.id, plantId: 'plant-2' },
    ],
  })

const createLayer = (
  currentUser: Layer.Layer<CurrentUser>,
  delegations?: DelegationRow[]
) =>
  Layer.mergeAll(currentUser, inMemory(delegations).layer, OuterTransactionLive)

describe('completeDelegation', () => {
  it('should fail when not the owner', async () => {
    const layer = createLayer(caretakerCurrentUser)

    const result = await Effect.runPromiseExit(
      completeDelegation(activeDelegation.id).pipe(Effect.provide(layer))
    )

    expect(failureOf(result)).toBeInstanceOf(DelegationNotAuthorizedError)
  })
})
