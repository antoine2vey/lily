import {
  createTestMembership,
  mockCanopyId,
} from '@lily/api/__tests__/fixtures/canopies'
import { schedulesFromPlants } from '@lily/api/__tests__/fixtures/care-schedules'
import { createTestNotification } from '@lily/api/__tests__/fixtures/notifications'
import {
  createTestPlant,
  type TestPlant,
  wateringSpec,
} from '@lily/api/__tests__/fixtures/plants'
import { createTestUser } from '@lily/api/__tests__/fixtures/users'
import {
  createCanopyStore,
  createMockCanopyRepository,
  createTestCanopyRow,
  type MockMembership,
} from '@lily/api/__tests__/mocks/canopy.repository'
import { createMockCareScheduleRepository } from '@lily/api/__tests__/mocks/care-schedule.repository'
import { createMockDelegationRepository } from '@lily/api/__tests__/mocks/delegation.repository'
import { createMockMessageQueue } from '@lily/api/__tests__/mocks/message-queue'
import { notificationMocks } from '@lily/api/__tests__/mocks/notification-table'
import { createMockPlantRepository } from '@lily/api/__tests__/mocks/plant.repository'
import { MockSqlClientLive } from '@lily/api/__tests__/mocks/sql-client'
import { createMockSubscriptionRepository } from '@lily/api/__tests__/mocks/subscription.repository'
import { createMockUserRepository } from '@lily/api/__tests__/mocks/user.repository'
import type { CanopyRow } from '@lily/api/repositories/canopy.repository'
import type { DelegationRow } from '@lily/api/repositories/delegation.repository'
import type { QueueMessage } from '@lily/api/services/message-queue/types'
import { checkAndCreateOverdueReminders } from '@lily/api/services/overdue-scheduler/scheduler'
import type { userSubscriptions } from '@lily/db/schema'
import {
  DEFAULT_ZONE,
  pickNotificationTime,
  type SlotRecipient,
  type TierConfig,
  ZoneName,
} from '@lily/shared'
import type { Notification } from '@lily/shared/notification'
import {
  Array as Arr,
  DateTime,
  Effect,
  Exit,
  Layer,
  Option,
  pipe,
  References,
} from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

const daysAgo = (days: number): Date =>
  new Date(Date.now() - days * 24 * 60 * 60 * 1000)

const activeCaretakers = ({
  delegations = [],
  delegationPlants = [],
}: {
  delegations?: DelegationRow[]
  delegationPlants?: Array<{ delegationId: string; plantId: string }>
}) =>
  Arr.flatMap(delegationPlants, ({ delegationId, plantId }) =>
    pipe(
      Arr.findFirst(
        delegations,
        (d) => d.id === delegationId && d.status === 'active'
      ),
      Option.map((d) => ({ plantId, caretakerId: d.caretakerId })),
      Option.toArray
    )
  )

const check = (
  plantsData: TestPlant[],
  users: ReturnType<typeof createTestUser>[],
  notifications: Notification[] = [],
  delegationData: {
    delegations?: DelegationRow[]
    delegationPlants?: Array<{ delegationId: string; plantId: string }>
  } = {},
  subscriptionOptions: Parameters<
    typeof createMockSubscriptionRepository
  >[0] = {},
  {
    memberships = [],
    mutes = [],
    canopies = [],
    queue = createMockMessageQueue(),
  }: {
    memberships?: MockMembership[]
    mutes?: Array<{ userId: string; plantId: string }>
    canopies?: CanopyRow[]
    queue?: ReturnType<typeof createMockMessageQueue>
  } = {}
) =>
  checkAndCreateOverdueReminders.pipe(
    Effect.provide(
      notificationMocks(notifications).over(
        Layer.mergeAll(
          createMockCareScheduleRepository({
            schedules: schedulesFromPlants(plantsData),
            plants: plantsData,
            memberships,
            mutes,
            caretakers: activeCaretakers(delegationData),
            timezones: Object.fromEntries([
              ...Arr.map(
                users,
                (u) => [u.id, u.timezone ?? DEFAULT_ZONE] as const
              ),
              ...Arr.map(canopies, (c) => [c.id, c.timezone] as const),
            ]),
          }),
          createMockCanopyRepository(
            createCanopyStore({ members: memberships, mutes, canopies })
          ),
          createMockPlantRepository({ plants: plantsData }),
          createMockUserRepository(users),
          createMockDelegationRepository(delegationData),
          createMockSubscriptionRepository(subscriptionOptions),
          queue,
          MockSqlClientLive
        )
      )
    ),
    Effect.provideService(References.MinimumLogLevel, 'None')
  )

const runCheck = (...args: Parameters<typeof check>) =>
  Effect.runPromise(check(...args))

const runCheckExit = (...args: Parameters<typeof check>) =>
  Effect.runPromiseExit(check(...args))

const premium = (userId: string): typeof userSubscriptions.$inferSelect => ({
  id: `sub-${userId}`,
  userId,
  tier: 'paid',
  status: 'active',
  trialStartsAt: null,
  trialEndsAt: null,
  currentPeriodStart: DateTime.toDateUtc(DateTime.nowUnsafe()),
  currentPeriodEnd: DateTime.toDateUtc(
    DateTime.add(DateTime.nowUnsafe(), { days: 30 })
  ),
  externalSubscriptionId: null,
  externalCustomerId: null,
  provider: 'revenuecat',
  productId: null,
  store: null,
  canceledAt: null,
  createdAt: DateTime.toDateUtc(DateTime.nowUnsafe()),
  updatedAt: DateTime.toDateUtc(DateTime.nowUnsafe()),
})

// ─────────────────────────────────────────────────
// A. pickNotificationTime — pure function tests
// ─────────────────────────────────────────────────

const anyone: SlotRecipient = {
  id: 'test-user',
  timezone: ZoneName.make('UTC'),
  doNotDisturb: false,
  doNotDisturbStart: null,
  doNotDisturbEnd: null,
}

describe('pickNotificationTime', () => {
  describe('random window selection', () => {
    it('should pick morning window when randomValue < 0.5', () => {
      const date = Effect.runSync(pickNotificationTime(anyone, 0.25))
      const hours = date.getUTCHours()
      // Morning window: 6:00-8:00
      expect(hours).toBeGreaterThanOrEqual(6)
      expect(hours).toBeLessThan(8)
    })

    it('should pick evening window when randomValue >= 0.5', () => {
      const date = Effect.runSync(pickNotificationTime(anyone, 0.75))
      const hours = date.getUTCHours()
      // Evening window: 18:00-22:00
      expect(hours).toBeGreaterThanOrEqual(18)
      expect(hours).toBeLessThan(22)
    })
  })

  describe('DND interaction', () => {
    it('should ignore DND when disabled', () => {
      // Even though times look like they'd block, dndEnabled=false means no check
      const date = Effect.runSync(
        pickNotificationTime(
          { ...anyone, doNotDisturbStart: '00:00', doNotDisturbEnd: '23:59' },
          0.25
        )
      )
      expect(date instanceof Date).toBe(true)
    })
  })
})

// ─────────────────────────────────────────────────
// B. checkAndCreateOverdueReminders — integration tests
// ─────────────────────────────────────────────────

describe('checkAndCreateOverdueReminders', () => {
  const defaultUser = createTestUser({
    id: 'user-1',
    careReminders: true,
    doNotDisturb: false,
    timezone: ZoneName.make('UTC'),
  })

  describe('delegated plants', () => {
    const owner = createTestUser({
      id: 'user-owner',
      careReminders: true,
      doNotDisturb: false,
      timezone: ZoneName.make('UTC'),
    })
    const caretaker = createTestUser({
      id: 'user-caretaker',
      careReminders: true,
      doNotDisturb: false,
      timezone: ZoneName.make('UTC'),
    })
    const delegationOf = (plantIds: ReadonlyArray<string>) => ({
      delegations: [
        {
          id: 'deleg-1',
          ownerId: 'user-owner',
          caretakerId: 'user-caretaker',
          status: 'active' as const,
          message: null,
          startDate: daysAgo(5),
          endDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
          respondedAt: null,
          canceledAt: null,
          completedAt: null,
          createdAt: daysAgo(5),
          updatedAt: daysAgo(5),
        },
      ],
      delegationPlants: Arr.map(plantIds, (plantId) => ({
        delegationId: 'deleg-1',
        plantId,
      })),
    })
    const ownedBy = (userId: string, ids: ReadonlyArray<string>) =>
      Arr.map(ids, (id, i) =>
        createTestPlant({
          id,
          userId,
          dateAdded: daysAgo(100 - i),
          scheduleSpecs: [wateringSpec({ nextCareAt: daysAgo(2) })],
        })
      )
    const remindedPlants = (notifications: Notification[], userId: string) =>
      Arr.map(
        Arr.filter(
          notifications,
          (n) => n.type === 'overdue_reminder' && n.userId === userId
        ),
        (n) => n.plantId
      )

    it('reminds a caretaker of their own and their delegated plants in the same run', async () => {
      const notifications: Notification[] = []
      const plants = [
        ...ownedBy('user-owner', ['d-1']),
        ...ownedBy('user-caretaker', ['own-1']),
      ]

      await runCheck(
        plants,
        [owner, caretaker],
        notifications,
        delegationOf(['d-1'])
      )

      const reminded = remindedPlants(notifications, 'user-caretaker')
      expect(reminded).toHaveLength(2)
      expect(reminded).toEqual(expect.arrayContaining(['d-1', 'own-1']))
    })

    it('reminds the caretaker even when the owner turned care reminders off', async () => {
      const notifications: Notification[] = []

      await runCheck(
        ownedBy('user-owner', ['d-1']),
        [createTestUser({ ...owner, careReminders: false }), caretaker],
        notifications,
        delegationOf(['d-1'])
      )

      expect(remindedPlants(notifications, 'user-caretaker')).toEqual(['d-1'])
    })
  })

  describe('subscription-based notification capping', () => {
    it('should send notifications for all plants when user has no plant limit (premium)', async () => {
      const notifications: Notification[] = []
      const plants = Arr.makeBy(8, (i) =>
        createTestPlant({
          id: `plant-${i}`,
          userId: 'user-1',
          dateAdded: daysAgo(100 - i),
          scheduleSpecs: [wateringSpec({ nextCareAt: daysAgo(2) })],
        })
      )

      await runCheck(
        plants,
        [defaultUser],
        notifications,
        {},
        {
          subscriptionsByUser: { 'user-1': premium('user-1') },
        }
      )
      const overdueNotifs = Arr.filter(
        notifications,
        (n) => n.type === 'overdue_reminder'
      )
      expect(overdueNotifs.length).toBe(8)

      // No resubscribe nudge
      const nudges = Arr.filter(
        notifications,
        (n) => n.type === 'resubscribe_nudge'
      )
      expect(nudges.length).toBe(0)
    })

    describe('when the tier table has gaps, as the plant limit reads it', () => {
      const freeRow: TierConfig = {
        tier: 'free',
        name: 'Free',
        priceMonthly: 0,
        maxPlants: 5,
        maxAiChatsMonthly: 10,
        maxCardScansMonthly: 5,
        maxPlantIdentifiesMonthly: 3,
      }
      const eightOverdue = Arr.makeBy(8, (i) =>
        createTestPlant({
          id: `plant-${i}`,
          userId: 'user-1',
          dateAdded: daysAgo(100 - i),
          scheduleSpecs: [wateringSpec({ nextCareAt: daysAgo(2) })],
        })
      )
      const overdueReminders = (notifications: Notification[]) =>
        Arr.filter(notifications, (n) => n.type === 'overdue_reminder')

      it('caps a premium user at the free default when their tier has no row', async () => {
        const notifications: Notification[] = []

        await runCheck(
          eightOverdue,
          [defaultUser],
          notifications,
          {},
          {
            subscriptionsByUser: { 'user-1': premium('user-1') },
            tierRows: [freeRow],
          }
        )

        expect(overdueReminders(notifications).length).toBe(5)
      })

      it('reminds a free user of every plant when the free tier has no plant limit', async () => {
        const notifications: Notification[] = []

        await runCheck(
          eightOverdue,
          [defaultUser],
          notifications,
          {},
          { tierRows: [{ ...freeRow, maxPlants: null }] }
        )

        expect(overdueReminders(notifications).length).toBe(8)
      })
    })

    it('should send resubscribe_nudge when free-tier user has overflow plants', async () => {
      const notifications: Notification[] = []
      const plants = Arr.makeBy(8, (i) =>
        createTestPlant({
          id: `plant-${i}`,
          userId: 'user-1',
          dateAdded: daysAgo(100 - i),
          scheduleSpecs: [wateringSpec({ nextCareAt: daysAgo(2) })],
        })
      )

      const enqueued: QueueMessage[] = []
      const exit = await runCheckExit(
        plants,
        [defaultUser],
        notifications,
        {},
        {},
        {
          queue: createMockMessageQueue({
            onEnqueue: (_, message) => enqueued.push(message),
          }),
        }
      )

      expect(Exit.isSuccess(exit)).toBe(true)
      const nudges = Arr.filter(
        notifications,
        (n) => n.type === 'resubscribe_nudge'
      )
      expect(nudges).toHaveLength(1)
      expect(nudges[0]).toMatchObject({
        userId: 'user-1',
        status: 'queued',
        metadata: {},
      })
      expect(
        Arr.filter(enqueued, (m) => m.topic === 'resubscribe_nudge')
      ).toMatchObject([
        { payload: { userId: 'user-1', notificationIds: [nudges[0]?.id] } },
      ])
    })

    it('records no resubscribe_nudge for a free-tier user with tips off', async () => {
      const notifications: Notification[] = []
      const plants = Arr.makeBy(8, (i) =>
        createTestPlant({
          id: `plant-${i}`,
          userId: 'user-1',
          dateAdded: daysAgo(100 - i),
          scheduleSpecs: [wateringSpec({ nextCareAt: daysAgo(2) })],
        })
      )

      const enqueued: QueueMessage[] = []
      const exit = await runCheckExit(
        plants,
        [createTestUser({ ...defaultUser, tips: false })],
        notifications,
        {},
        {},
        {
          queue: createMockMessageQueue({
            onEnqueue: (_, message) => enqueued.push(message),
          }),
        }
      )

      expect(Exit.isSuccess(exit)).toBe(true)
      expect(Arr.map(notifications, (n) => n.type)).toEqual(
        Arr.makeBy(5, () => 'overdue_reminder')
      )
      expect(Arr.map(enqueued, (m) => m.topic)).not.toContain(
        'resubscribe_nudge'
      )
    })

    it('should NOT send resubscribe_nudge when nudge already sent today', async () => {
      const existingNudge = createTestNotification({
        id: 'nudge-existing',
        type: 'resubscribe_nudge',
        status: 'sent',
        userId: 'user-1',
        createdAt: new Date(),
      })
      const notifications: Notification[] = [existingNudge]
      const plants = Arr.makeBy(8, (i) =>
        createTestPlant({
          id: `plant-${i}`,
          userId: 'user-1',
          dateAdded: daysAgo(100 - i),
          scheduleSpecs: [wateringSpec({ nextCareAt: daysAgo(2) })],
        })
      )

      await runCheck(plants, [defaultUser], notifications)

      // Should still have only the one existing nudge, not a second
      const nudges = Arr.filter(
        notifications,
        (n) => n.type === 'resubscribe_nudge'
      )
      expect(nudges.length).toBe(1)
      expect(nudges[0]?.id).toBe('nudge-existing')
    })

    it('should NOT send nudge or cap when free-tier user has exactly maxPlants overdue', async () => {
      const notifications: Notification[] = []
      const plants = Arr.makeBy(5, (i) =>
        createTestPlant({
          id: `plant-${i}`,
          userId: 'user-1',
          dateAdded: daysAgo(100 - i),
          scheduleSpecs: [wateringSpec({ nextCareAt: daysAgo(2) })],
        })
      )

      await runCheck(plants, [defaultUser], notifications)

      const overdueNotifs = Arr.filter(
        notifications,
        (n) => n.type === 'overdue_reminder'
      )
      expect(overdueNotifs.length).toBe(5)

      const nudges = Arr.filter(
        notifications,
        (n) => n.type === 'resubscribe_nudge'
      )
      expect(nudges.length).toBe(0)
    })
  })

  describe('Canopy plants', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    const member1 = createTestUser({
      id: 'user-1',
      careReminders: true,
      doNotDisturb: false,
      timezone: ZoneName.make('UTC'),
    })
    const member2 = createTestUser({
      id: 'user-2',
      careReminders: true,
      doNotDisturb: false,
      timezone: ZoneName.make('UTC'),
    })
    const memberships = [
      createTestMembership({ userId: 'user-1', role: 'owner' }),
      createTestMembership({ userId: 'user-2' }),
    ]

    const canopyPlants = (count: number) =>
      Arr.makeBy(count, (i) =>
        createTestPlant({
          id: `canopy-plant-${i}`,
          userId: null,
          canopyId: mockCanopyId,
          dateAdded: daysAgo(100 - i * 10),
          scheduleSpecs: [wateringSpec({ nextCareAt: daysAgo(2) })],
        })
      )

    const rowsFor = (notifications: Notification[], userId: string) => ({
      reminders: Arr.filter(
        notifications,
        (n) => n.type === 'overdue_reminder' && n.userId === userId
      ),
      nudges: Arr.filter(
        notifications,
        (n) => n.type === 'resubscribe_nudge' && n.userId === userId
      ),
    })

    it('waits for the end of the Canopy day before a member west of it hears the plant is overdue', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2099-07-15T13:00:00.000Z'))
      const newYorker = createTestUser({
        id: 'user-2',
        careReminders: true,
        doNotDisturb: false,
        timezone: ZoneName.make('America/New_York'),
      })
      const parisMidnightJul15 = new Date('2099-07-14T22:00:00.000Z')
      const notifications: Notification[] = []

      await runCheck(
        [
          createTestPlant({
            id: 'due-today-in-paris',
            userId: null,
            canopyId: mockCanopyId,
            scheduleSpecs: [
              wateringSpec({
                nextCareAt: parisMidnightJul15,
                dueDay: '2099-07-15',
              }),
            ],
          }),
        ],
        [member1, newYorker],
        notifications,
        {},
        {},
        {
          memberships,
          canopies: [
            createTestCanopyRow({
              id: mockCanopyId,
              timezone: ZoneName.make('Europe/Paris'),
            }),
          ],
        }
      )

      expect(
        Arr.filter(notifications, (n) => n.type === 'overdue_reminder')
      ).toEqual([])
    })

    it('caps a free Canopy at the free tier for every member, with one nudge each', async () => {
      const notifications: Notification[] = []

      await runCheck(
        canopyPlants(6),
        [member1, member2],
        notifications,
        {},
        {},
        { memberships }
      )

      for (const userId of ['user-1', 'user-2']) {
        const { reminders, nudges } = rowsFor(notifications, userId)
        expect(reminders.length).toBe(5)
        expect(Arr.map(reminders, (n) => n.plantId)).not.toContain(
          'canopy-plant-5'
        )
        expect(
          new Set(Arr.map(reminders, (n) => n.scheduledAt?.getTime())).size
        ).toBe(1)
        expect(nudges.length).toBe(1)
      }
    })

    it('lifts the cap for every member when one member is premium', async () => {
      const notifications: Notification[] = []

      await runCheck(
        canopyPlants(6),
        [member1, member2],
        notifications,
        {},
        { subscriptionsByUser: { 'user-2': premium('user-2') } },
        { memberships }
      )

      for (const userId of ['user-1', 'user-2']) {
        const { reminders, nudges } = rowsFor(notifications, userId)
        expect(reminders.length).toBe(6)
        expect(nudges.length).toBe(0)
      }
    })

    it('keeps the personal cap on a free member of a premium Canopy', async () => {
      const notifications: Notification[] = []
      const personal = Arr.makeBy(6, (i) =>
        createTestPlant({
          id: `personal-plant-${i}`,
          userId: 'user-1',
          dateAdded: daysAgo(100 - i * 10),
          scheduleSpecs: [wateringSpec({ nextCareAt: daysAgo(2) })],
        })
      )

      await runCheck(
        [...personal, ...canopyPlants(1)],
        [member1, member2],
        notifications,
        {},
        { subscriptionsByUser: { 'user-2': premium('user-2') } },
        { memberships }
      )

      const { reminders, nudges } = rowsFor(notifications, 'user-1')
      const plantIds = Arr.map(reminders, (n) => n.plantId)
      expect(plantIds).toHaveLength(6)
      expect(plantIds).toContain('canopy-plant-0')
      expect(plantIds).not.toContain('personal-plant-5')
      expect(nudges.length).toBe(1)
    })
  })
})
