import { mockCanopyId } from '@lily/api/__tests__/fixtures/canopies'
import {
  createCanopyStore,
  createTestCanopyRow,
  type MockCanopyStore,
} from '@lily/api/__tests__/mocks/canopy.repository'
import type { createOutboxTimeline } from '@lily/api/__tests__/mocks/outbox-timeline'
import {
  canopyWorld,
  pushesOf,
  type WorldServices,
} from '@lily/api/__tests__/services/canopy/canopy-world'
import { Canopy } from '@lily/api/contexts/canopy'
import { deleteMyCanopy } from '@lily/api/services/canopy/endpoints/delete-my-canopy'
import { leaveMyCanopy } from '@lily/api/services/canopy/endpoints/leave-my-canopy'
import { CanopyNotFoundError, NotCanopyOwnerError } from '@lily/shared'
import type { Notification } from '@lily/shared/notification'
import { failureOf } from '@lily/shared/testing'
import { Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

const home = (): MockCanopyStore =>
  createCanopyStore({
    canopies: [createTestCanopyRow({ id: 'canopy-1', name: 'Home' })],
    members: [
      {
        canopyId: mockCanopyId,
        userId: 'lily',
        name: 'Lily',
        role: 'member',
        joinedAt: new Date('2024-06-01'),
      },
      {
        canopyId: mockCanopyId,
        userId: 'alex',
        name: 'Alex',
        role: 'owner',
        joinedAt: new Date('2024-01-01'),
      },
      {
        canopyId: mockCanopyId,
        userId: 'sam',
        name: 'Sam',
        role: 'member',
        joinedAt: new Date('2024-03-01'),
      },
    ],
    plants: [
      {
        id: 'fern',
        canopyId: mockCanopyId,
        userId: null,
        remindersEnabled: true,
        diedAt: null,
      },
    ],
    rooms: [{ id: 'kitchen', canopyId: mockCanopyId, userId: null }],
  })

const run = <A, E>(
  store: MockCanopyStore,
  actor: string,
  effect: Effect.Effect<A, E, WorldServices>,
  notifications: Notification[] = [],
  timeline?: ReturnType<typeof createOutboxTimeline>
) =>
  Effect.runPromiseExit(
    Effect.provide(
      effect,
      canopyWorld(
        store,
        { id: actor, name: actor },
        notifications,
        [],
        timeline
      ).layer
    )
  )

const roleOf = (store: MockCanopyStore, userId: string) =>
  store.members.find((m) => m.userId === userId)?.role

describe('leave', () => {
  it('keeps the owner when a member leaves, and pushes the owner', async () => {
    const store = home()
    const notifications: Notification[] = []

    await run(store, 'lily', leaveMyCanopy(), notifications)

    expect(roleOf(store, 'alex')).toBe('owner')
    expect(roleOf(store, 'lily')).toBeUndefined()
    expect(pushesOf(notifications, 'canopy_member_left')).toEqual(['alex'])
  })

  it('answers not found for a user in no Canopy, and the deletion form is a no-op', async () => {
    const store = home()

    const endpoint = await run(store, 'stranger', leaveMyCanopy())
    const deletion = await run(
      store,
      'stranger',
      Effect.flatMap(Canopy, (canopy) =>
        canopy.leaveForDeletion('stranger', 'soft')(Effect.void)
      )
    )

    expect(failureOf(endpoint)).toEqual(new CanopyNotFoundError())
    expect(Exit.isSuccess(deletion)).toBe(true)
    expect(store.members).toHaveLength(3)
  })
})

describe('deleteMyCanopy', () => {
  it('is the owner only', async () => {
    const store = home()
    const exit = await run(store, 'lily', deleteMyCanopy())
    expect(failureOf(exit)).toEqual(new NotCanopyOwnerError())
    expect(store.canopies).toHaveLength(1)
  })
})

describe('leave and the invite link', () => {
  const inviteBy = (store: MockCanopyStore, userId: string) => {
    store.invites.push({
      canopyId: mockCanopyId,
      tokenHash: `hash-${userId}`,
      createdByUserId: userId,
      expiresAt: new Date(Date.now() + 86_400_000),
      revokedAt: null,
    })
    return store
  }
  const live = (store: MockCanopyStore) =>
    store.invites.filter((i) => i.revokedAt === null).map((i) => i.tokenHash)

  it('revokes the link the leaver made', async () => {
    const store = inviteBy(home(), 'lily')
    await run(store, 'lily', leaveMyCanopy())
    expect(live(store)).toEqual([])
  })

  it("keeps another member's link", async () => {
    const store = inviteBy(home(), 'lily')
    await run(store, 'sam', leaveMyCanopy())
    expect(live(store)).toEqual(['hash-lily'])
  })
})
