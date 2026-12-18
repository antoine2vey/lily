import { mockCanopyId } from '@lily/api/__tests__/fixtures/canopies'
import { createTestSchedule } from '@lily/api/__tests__/fixtures/care-schedules'
import { createTestNotification } from '@lily/api/__tests__/fixtures/notifications'
import {
  createCanopyStore,
  createTestCanopyRow,
  type MockCanopyStore,
} from '@lily/api/__tests__/mocks/canopy.repository'
import { createOutboxTimeline } from '@lily/api/__tests__/mocks/outbox-timeline'
import {
  canopyWorld,
  type WorldServices,
} from '@lily/api/__tests__/services/canopy/canopy-world'
import { hashInviteToken } from '@lily/api/contexts/canopy'
import { CanopyRepository } from '@lily/api/repositories/canopy.repository'
import { acceptCanopyInvite } from '@lily/api/services/canopy/endpoints/accept-canopy-invite'
import { createCanopy } from '@lily/api/services/canopy/endpoints/create-canopy'
import { createCanopyInvite } from '@lily/api/services/canopy/endpoints/create-canopy-invite'
import { getMyCanopy } from '@lily/api/services/canopy/endpoints/get-my-canopy'
import { removeCanopyMember } from '@lily/api/services/canopy/endpoints/remove-canopy-member'
import { updateMyCanopy } from '@lily/api/services/canopy/endpoints/update-my-canopy'
import type { CanopyId } from '@lily/shared'
import {
  AlreadyInCanopyError,
  CANOPY_INVITE_TOKEN_LENGTH,
  CANOPY_JOIN_URL_PREFIX,
  CanopyInviteExpiredError,
  CanopyInviteNotFoundError,
  CanopyMemberNotFoundError,
  NotCanopyOwnerError,
  ZoneName,
} from '@lily/shared'
import type { Notification } from '@lily/shared/notification'
import { failureOf } from '@lily/shared/testing'
import { Array, Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

const day = 24 * 60 * 60 * 1000

const homeWithAlex = (): MockCanopyStore =>
  createCanopyStore({
    canopies: [createTestCanopyRow({ id: 'canopy-1', name: 'Home' })],
    members: [
      {
        canopyId: mockCanopyId,
        userId: 'alex',
        name: 'Alex',
        role: 'owner',
        joinedAt: new Date('2024-01-01'),
      },
    ],
  })

const withInvite = (
  store: MockCanopyStore,
  token: string,
  expiresAt = new Date(Date.now() + day)
) => {
  store.invites.push({
    canopyId: mockCanopyId,
    tokenHash: hashInviteToken(token),
    createdByUserId: 'alex',
    expiresAt,
    revokedAt: null,
  })
  return store
}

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

describe('createCanopy', () => {
  it('reads the new Canopy back before the transaction that created it commits', async () => {
    const timeline = createOutboxTimeline()

    const exit = await run(
      createCanopyStore(),
      'user-1',
      Effect.flatMap(CanopyRepository, (repo) =>
        Effect.provideService(
          createCanopy({ name: 'Our Flat' }),
          CanopyRepository,
          {
            ...repo,
            findById: (id) =>
              Effect.andThen(
                Effect.sync(() => timeline.record('read')),
                repo.findById(id)
              ),
          }
        )
      ),
      [],
      timeline
    )

    expect(Exit.isSuccess(exit)).toBe(true)
    expect(timeline.events).toEqual(['begin', 'read', 'commit'])
  })
})

describe('acceptCanopyInvite', () => {
  it('answers an expired link with InviteExpired', async () => {
    const store = withInvite(homeWithAlex(), 'tok', new Date(Date.now() - 1))

    const exit = await run(store, 'lily', acceptCanopyInvite('tok'))

    expect(failureOf(exit)).toEqual(new CanopyInviteExpiredError())
    expect(store.members).toHaveLength(1)
  })

  it('names the Canopy a member of another one is already in', async () => {
    const store = withInvite(homeWithAlex(), 'tok')
    store.canopies.push(createTestCanopyRow({ id: 'canopy-2', name: 'Cabin' }))
    store.members.push({
      canopyId: 'canopy-2' as CanopyId,
      userId: 'sam',
      role: 'owner',
      joinedAt: new Date('2024-01-01'),
    })

    const exit = await run(store, 'sam', acceptCanopyInvite('tok'))

    expect(failureOf(exit)).toEqual(
      new AlreadyInCanopyError({ canopyName: 'Cabin' })
    )
  })

  it('accepts a link to the Canopy the user is in again, with no push', async () => {
    const store = withInvite(homeWithAlex(), 'tok')
    const notifications: Notification[] = []

    const exit = await run(
      store,
      'alex',
      acceptCanopyInvite('tok'),
      notifications
    )

    expect(Exit.isSuccess(exit)).toBe(true)
    expect(store.members).toHaveLength(1)
    expect(notifications).toEqual([])
  })
})

describe('acceptCanopyInvite reminders', () => {
  const sharedFern = (store: MockCanopyStore) => {
    store.plants.push({
      id: 'fern',
      canopyId: mockCanopyId,
      userId: null,
      remindersEnabled: true,
      diedAt: null,
    })
    return [
      createTestSchedule({
        plantId: 'fern',
        nextCareAt: new Date(Date.now() + 3 * day),
      }),
    ]
  }

  it('leaves an existing member reminders alone when they open the link again', async () => {
    const store = withInvite(homeWithAlex(), 'tok')
    const schedules = sharedFern(store)
    const kept = createTestNotification({
      id: 'kept',
      userId: 'alex',
      plantId: 'fern',
      type: 'watering_reminder',
      status: 'pending',
    })
    const notifications: Notification[] = [kept]

    const exit = await Effect.runPromiseExit(
      Effect.provide(
        acceptCanopyInvite('tok'),
        canopyWorld(
          store,
          { id: 'alex', name: 'alex' },
          notifications,
          schedules
        ).layer
      )
    )

    expect(Exit.isSuccess(exit)).toBe(true)
    expect(Array.map(notifications, (n) => n.id)).toEqual(['kept'])
  })

  it('gives a new member their own reminder for the Canopy plants', async () => {
    const store = withInvite(homeWithAlex(), 'tok')
    const schedules = sharedFern(store)
    const notifications: Notification[] = []

    const exit = await Effect.runPromiseExit(
      Effect.provide(
        acceptCanopyInvite('tok'),
        canopyWorld(
          store,
          { id: 'lily', name: 'lily' },
          notifications,
          schedules
        ).layer
      )
    )

    expect(Exit.isSuccess(exit)).toBe(true)
    expect(
      Array.filter(notifications, (n) => n.type === 'watering_reminder').map(
        (n) => [n.userId, n.plantId]
      )
    ).toEqual([['lily', 'fern']])
  })
})

describe('createCanopyInvite', () => {
  it('returns a join URL, stores only the hash, and revokes the previous link', async () => {
    const store = homeWithAlex()

    const first = await run(store, 'alex', createCanopyInvite())
    const second = await run(store, 'alex', createCanopyInvite())
    if (!Exit.isSuccess(first) || !Exit.isSuccess(second)) {
      throw new Error('invite creation failed')
    }
    const tokenOf = (url: string) => url.slice(CANOPY_JOIN_URL_PREFIX.length)
    const firstToken = tokenOf(first.value.url)

    expect(first.value.url.startsWith(CANOPY_JOIN_URL_PREFIX)).toBe(true)
    expect(Buffer.from(firstToken, 'base64url')).toHaveLength(32)
    expect(firstToken).toHaveLength(CANOPY_INVITE_TOKEN_LENGTH)
    expect(store.invites.map((i) => i.tokenHash)).not.toContain(firstToken)
    expect(
      failureOf(await run(store, 'lily', acceptCanopyInvite(firstToken)))
    ).toEqual(new CanopyInviteNotFoundError())
    expect(
      Exit.isSuccess(
        await run(store, 'lily', acceptCanopyInvite(tokenOf(second.value.url)))
      )
    ).toBe(true)
  })
})

describe('getMyCanopy', () => {
  it('lists members by join date and the active invite', async () => {
    const store = withInvite(homeWithAlex(), 'tok')
    store.members.unshift({
      canopyId: mockCanopyId,
      userId: 'lily',
      role: 'member',
      joinedAt: new Date('2024-05-01'),
    })

    const exit = await run(store, 'lily', getMyCanopy())
    if (!Exit.isSuccess(exit)) throw new Error('getMyCanopy failed')

    expect(exit.value.canopy?.members.map((m) => m.userId)).toEqual([
      'alex',
      'lily',
    ])
    expect(exit.value.canopy?.role).toBe('member')
    expect(exit.value.canopy?.invite).not.toBeNull()
  })

  it('answers null for a user in no Canopy', async () => {
    const exit = await run(homeWithAlex(), 'lily', getMyCanopy())
    expect(exit).toEqual(Exit.succeed({ canopy: null }))
  })
})

describe('updateMyCanopy', () => {
  const withLily = () => {
    const store = homeWithAlex()
    store.members.push({
      canopyId: mockCanopyId,
      userId: 'lily',
      role: 'member',
      joinedAt: new Date('2024-05-01'),
    })
    return store
  }

  it('lets any member rename', async () => {
    const store = withLily()
    const exit = await run(store, 'lily', updateMyCanopy({ name: 'Nest' }))
    expect(Exit.isSuccess(exit)).toBe(true)
    expect(store.canopies[0]?.name).toBe('Nest')
  })

  it('keeps the timezone and location to the owner', async () => {
    const store = withLily()
    const exit = await run(
      store,
      'lily',
      updateMyCanopy({ name: 'Nest', timezone: ZoneName.make('Asia/Tokyo') })
    )
    expect(failureOf(exit)).toEqual(new NotCanopyOwnerError())
    expect(store.canopies[0]).toMatchObject({
      name: 'Home',
      timezone: 'Europe/Paris',
    })

    const owner = await run(
      store,
      'alex',
      updateMyCanopy({ latitude: 48.85, longitude: 2.35 })
    )
    expect(Exit.isSuccess(owner)).toBe(true)
    expect(store.canopies[0]).toMatchObject({
      latitude: 48.85,
      longitude: 2.35,
    })
  })
})

describe('removeCanopyMember', () => {
  const withLily = () => {
    const store = homeWithAlex()
    store.members.push({
      canopyId: mockCanopyId,
      userId: 'lily',
      role: 'member',
      joinedAt: new Date('2024-05-01'),
    })
    return store
  }

  it('drops the member, their mutes, and their pending reminders, then pushes them', async () => {
    const store = withLily()
    store.plants.push({
      id: 'canopy-plant',
      canopyId: mockCanopyId,
      userId: null,
      remindersEnabled: true,
      diedAt: null,
    })
    store.mutes.push({ userId: 'lily', plantId: 'canopy-plant' })
    const notifications: Notification[] = [
      {
        id: 'n-1',
        type: 'watering_reminder',
        scheduledAt: new Date(),
        isRead: false,
        status: 'pending',
        retryCount: 0,
        userId: 'lily',
        plantId: 'canopy-plant',
        createdAt: new Date(),
      },
    ]

    withInvite(store, 'shared-link')

    const timeline = createOutboxTimeline()
    const exit = await run(
      store,
      'alex',
      removeCanopyMember('lily'),
      notifications,
      timeline
    )

    expect(Exit.isSuccess(exit)).toBe(true)
    expect(store.members.map((m) => m.userId)).toEqual(['alex'])
    expect(store.mutes).toEqual([])
    expect(store.invites.map((i) => i.revokedAt !== null)).toEqual([true])
    expect(notifications).toMatchObject([
      {
        userId: 'lily',
        type: 'canopy_member_removed',
        status: 'queued',
        metadata: {},
      },
    ])
    expect(timeline.events).toEqual([
      'begin',
      'insert canopy_member_removed lily',
      'commit',
      'enqueue canopy_member_removed lily',
    ])
  })

  it('is the owner only', async () => {
    const store = withLily()
    const exit = await run(store, 'lily', removeCanopyMember('alex'))
    expect(failureOf(exit)).toEqual(new NotCanopyOwnerError())
    expect(store.members).toHaveLength(2)
  })

  it('does not remove the owner themselves or a stranger', async () => {
    const store = withLily()
    expect(
      failureOf(await run(store, 'alex', removeCanopyMember('alex')))
    ).toEqual(new CanopyMemberNotFoundError())
    expect(
      failureOf(await run(store, 'alex', removeCanopyMember('stranger')))
    ).toEqual(new CanopyMemberNotFoundError())
    expect(store.members).toHaveLength(2)
  })
})
