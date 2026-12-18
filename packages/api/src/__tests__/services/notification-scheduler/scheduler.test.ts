import { createTestSchedule } from '@lily/api/__tests__/fixtures/care-schedules'
import { createTestDeviceToken } from '@lily/api/__tests__/fixtures/device-tokens'
import { createTestNotification } from '@lily/api/__tests__/fixtures/notifications'
import {
  createTestPlant,
  type PlantRecord,
} from '@lily/api/__tests__/fixtures/plants'
import type { UserFixture } from '@lily/api/__tests__/fixtures/users'
import { createTestUser } from '@lily/api/__tests__/fixtures/users'
import { createMockActivityPushTokenRepository } from '@lily/api/__tests__/mocks/activity-push-token.repository'
import { MockAlerterLive } from '@lily/api/__tests__/mocks/alerter'
import { createMockCanopyRepository } from '@lily/api/__tests__/mocks/canopy.repository'
import { createMockCareLogRepository } from '@lily/api/__tests__/mocks/care-log.repository'
import { createMockCareScheduleRepository } from '@lily/api/__tests__/mocks/care-schedule.repository'
import { createMockDelegationRepository } from '@lily/api/__tests__/mocks/delegation.repository'
import { createMockDeviceTokenRepository } from '@lily/api/__tests__/mocks/device-token.repository'
import { createMockMessageQueue } from '@lily/api/__tests__/mocks/message-queue'
import { notificationMocks } from '@lily/api/__tests__/mocks/notification-table'
import { createMockPlantRepository } from '@lily/api/__tests__/mocks/plant.repository'
import { createMockPushService } from '@lily/api/__tests__/mocks/push.service'
import { MockSqlClientLive } from '@lily/api/__tests__/mocks/sql-client'
import { createMockUserRepository } from '@lily/api/__tests__/mocks/user.repository'
import type { CareScheduleRow } from '@lily/api/repositories/care-schedule.repository'
import {
  dispatchNow,
  recordNotification,
} from '@lily/api/services/helpers/schedule-notification'
import {
  QueueConnectionError,
  type QueueMessage,
  QueueOperationError,
} from '@lily/api/services/message-queue/types'
import { pollAndEnqueue } from '@lily/api/services/notification-scheduler/scheduler'
import type { NotificationContent } from '@lily/api/services/notification-scheduler/translations'
import { buildNotificationContent } from '@lily/api/services/notification-scheduler/translations/care'
import { processMessage } from '@lily/api/services/notification-scheduler/worker'
import type { PushMessage } from '@lily/api/services/push/types'
import type { NotificationTopic } from '@lily/shared'
import { ZoneName } from '@lily/shared'
import type { Notification } from '@lily/shared/notification'
import {
  Array as Arr,
  Effect,
  Layer,
  Logger,
  Option,
  Predicate,
  References,
} from 'effect'
import { describe, expect, it, vi } from 'vitest'

const gateMocks = (schedules: CareScheduleRow[] = []) =>
  Layer.mergeAll(
    createMockCareScheduleRepository({
      schedules,
      plants: Arr.map(schedules, (s) =>
        createTestPlant({ id: s.plantId, userId: 'user-1' })
      ),
      dueUnlessScheduled: true,
    }),
    createMockDelegationRepository(),
    createMockCanopyRepository([])
  )

const GateMocksLive = gateMocks()

const overdueSchedule = (plantId: string) =>
  createTestSchedule({
    plantId,
    nextCareAt: new Date(Date.now() - 2 * 86_400_000),
  })

// Default user with all notifications enabled and DND off
const defaultUser = createTestUser({
  id: 'user-1',
  careReminders: true,
  doNotDisturb: false,
  timezone: ZoneName.make('UTC'),
})

type Delivered = QueueMessage & {
  readonly push: NotificationContent | undefined
  readonly rows: ReadonlyArray<Notification>
}

const deliver = (
  message: QueueMessage,
  notifications: ReturnType<typeof createTestNotification>[],
  users: UserFixture[],
  plantsData: PlantRecord[],
  schedules: CareScheduleRow[]
) => {
  const pushes: PushMessage[] = []
  const copies = structuredClone(notifications)
  return processMessage(message, 'claim-1').pipe(
    Effect.provide(
      Layer.mergeAll(
        MockAlerterLive,
        MockSqlClientLive,
        createMockPushService({ onSendBatch: (msgs) => pushes.push(...msgs) }),
        createMockDeviceTokenRepository(
          Arr.map(users, (user) => createTestDeviceToken({ userId: user.id }))
        ),
        notificationMocks(copies).delivery,
        createMockActivityPushTokenRepository(),
        createMockCareLogRepository([]),
        gateMocks(schedules),
        createMockUserRepository(users),
        createMockPlantRepository({ plants: plantsData })
      )
    ),
    Effect.map(
      (): Delivered => ({
        ...message,
        push: Option.getOrUndefined(
          Option.map(Arr.head(pushes), ({ title, body }) => ({ title, body }))
        ),
        rows: Arr.filter(copies, (row) =>
          Arr.contains(message.payload.notificationIds, row.id)
        ),
      })
    )
  )
}

const runPollAndEnqueue = (
  notifications: ReturnType<typeof createTestNotification>[],
  users: UserFixture[],
  onEnqueue?: (topic: NotificationTopic, message: Delivered) => void,
  plantsData: PlantRecord[] = [],
  schedules: CareScheduleRow[] = []
) => {
  const enqueued: QueueMessage[] = []
  return Effect.runPromise(
    Effect.gen(function* () {
      const filledBatch = yield* pollAndEnqueue.pipe(
        Effect.provide(
          Layer.mergeAll(
            MockSqlClientLive,
            notificationMocks(notifications).delivery,
            createMockMessageQueue({
              onEnqueue: (_, message) => enqueued.push(message),
            }),
            gateMocks(schedules),
            createMockUserRepository(users),
            createMockPlantRepository({ plants: plantsData })
          )
        )
      )
      yield* Effect.forEach(enqueued, (message) =>
        deliver(message, notifications, users, plantsData, schedules).pipe(
          Effect.map((delivered) => onEnqueue?.(message.topic, delivered))
        )
      )
      return filledBatch
    }).pipe(Effect.provideService(References.MinimumLogLevel, 'None'))
  )
}

describe('Notification Scheduler', () => {
  describe('pollAndEnqueue', () => {
    it('sends each notification with metadata on its own, metadata kept', async () => {
      const enqueued: QueueMessage[] = []
      const request = (id: string, delegationId: string) =>
        createTestNotification({
          id,
          type: 'delegation_request',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-1',
          metadata: { delegationId },
        })

      await runPollAndEnqueue(
        [
          request('deleg-req-1', 'delegation-a'),
          request('deleg-req-2', 'delegation-b'),
        ],
        [defaultUser],
        (_, message) => enqueued.push(message)
      )

      expect(
        Arr.map(enqueued, (m) => [
          m.payload.notificationIds,
          m.payload.metadata,
        ])
      ).toEqual([
        [['deleg-req-1'], { delegationId: 'delegation-a' }],
        [['deleg-req-2'], { delegationId: 'delegation-b' }],
      ])
    })

    it('resends a delegation request whose fast-path enqueue failed with its delegationId', async () => {
      const notifications: Notification[] = []
      const enqueued: QueueMessage[] = []

      await Effect.runPromise(
        recordNotification(
          'delegation_request',
          'user-1',
          { senderName: 'Bob' },
          'en',
          { delegationId: 'delegation-a' }
        ).pipe(
          Effect.flatMap(dispatchNow),
          Effect.provide(
            Layer.mergeAll(
              notificationMocks(notifications).notices,
              MockSqlClientLive,
              createMockMessageQueue({
                enqueueFailure: new QueueConnectionError({
                  message: 'redis down',
                }),
              })
            )
          ),
          Effect.provideService(References.MinimumLogLevel, 'None')
        )
      )
      await runPollAndEnqueue(notifications, [defaultUser], (_, message) =>
        enqueued.push(message)
      )

      expect(Arr.map(enqueued, (m) => m.payload.metadata)).toEqual([
        { delegationId: 'delegation-a' },
      ])
    })

    const follow = (id: string, metadata?: Notification['metadata']) =>
      createTestNotification({
        id,
        type: 'new_follower',
        status: 'pending',
        title: 'New follower',
        body: 'Someone follows you',
        scheduledAt: new Date(Date.now() - 60000),
        userId: 'user-1',
        ...(metadata ? { metadata } : {}),
      })

    it('sends a follow stored without metadata apart from one with a sender', async () => {
      const enqueued: QueueMessage[] = []

      await runPollAndEnqueue(
        [follow('follow-legacy'), follow('follow-2', { senderId: 'bob' })],
        [defaultUser],
        (_, message) => enqueued.push(message)
      )

      expect(
        Arr.map(enqueued, (m) => [
          m.payload.notificationIds,
          Predicate.hasProperty(m.payload, 'metadata')
            ? m.payload.metadata
            : 'no metadata key',
        ])
      ).toEqual([
        [['follow-legacy'], 'no metadata key'],
        [['follow-2'], { senderId: 'bob' }],
      ])
    })

    it('sends two follows stored without metadata for one user as two pushes', async () => {
      const enqueued: QueueMessage[] = []

      await runPollAndEnqueue(
        [follow('follow-1'), follow('follow-2')],
        [defaultUser],
        (_, message) => enqueued.push(message)
      )

      expect(Arr.map(enqueued, (m) => m.payload.notificationIds)).toEqual([
        ['follow-1'],
        ['follow-2'],
      ])
    })

    it('drops a row whose metadata does not match its topic', async () => {
      const enqueued: QueueMessage[] = []
      const notifications = [
        createTestNotification({
          id: 'deleg-bad',
          type: 'delegation_request',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-1',
          metadata: JSON.parse('{"delegationId":5}'),
        }),
      ]

      await runPollAndEnqueue(notifications, [defaultUser], (_, message) =>
        enqueued.push(message)
      )

      expect(enqueued).toEqual([])
      expect(notifications).toEqual([])
    })

    it.each([
      ['delegation_request', { delegationId: '' }],
      ['new_follower', { senderId: '' }],
      ['canopy_invitation', { invitationId: '' }],
    ] as const)('drops a %s row whose id is empty', async (type, metadata) => {
      const enqueued: QueueMessage[] = []
      const notifications = [
        createTestNotification({
          id: 'empty-id',
          type,
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-1',
          metadata,
        }),
      ]

      await runPollAndEnqueue(notifications, [defaultUser], (_, message) =>
        enqueued.push(message)
      )

      expect(enqueued).toEqual([])
      expect(notifications).toEqual([])
    })

    it('drops a malformed row and still sends the rows after it on the same poll', async () => {
      const enqueued: QueueMessage[] = []
      const notifications = [
        follow('follow-bad', { senderId: '' }),
        follow('follow-1', { senderId: 'ada' }),
        follow('follow-2', { senderId: 'bob' }),
      ]

      await runPollAndEnqueue(notifications, [defaultUser], (_, message) =>
        enqueued.push(message)
      )

      expect(Arr.map(enqueued, (m) => m.payload.notificationIds)).toEqual([
        ['follow-1'],
        ['follow-2'],
      ])
      expect(Arr.map(notifications, (n) => n.id)).toEqual([
        'follow-1',
        'follow-2',
      ])
    })
  })

  describe('notification grouping', () => {
    it('merges every care type for the same user into one message', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: Delivered
      }[] = []

      const plant1 = createTestPlant({ id: 'plant-1', name: 'Monstera' })
      const plant2 = createTestPlant({ id: 'plant-2', name: 'Pothos' })

      const notifications = [
        createTestNotification({
          id: 'water-1',
          type: 'watering_reminder',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-1',
          plantId: 'plant-1',
        }),
        createTestNotification({
          id: 'fert-1',
          type: 'fertilization_reminder',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-1',
          plantId: 'plant-2',
        }),
      ]

      await runPollAndEnqueue(
        notifications,
        [defaultUser],
        (topic, message) => enqueuedMessages.push({ topic, message }),
        [plant1, plant2]
      )

      expect(enqueuedMessages).toHaveLength(1)
      const [only] = enqueuedMessages
      // Watering outranks fertilization in CARE_TOPIC_PRIORITY.
      expect(only?.topic).toBe('watering_reminder')
      expect(only?.message.payload.notificationIds).toEqual([
        'water-1',
        'fert-1',
      ])
      expect(only?.message.payload.plantIds).toEqual(['plant-1', 'plant-2'])
      expect(only?.message.push?.title).toBe('🌱 2 plants need care today')
      expect(only?.message.push?.body).toBe(
        'Monstera (watering), Pothos (fertilizing)'
      )
    })

    it('merges watering + misting for one plant into a single banner', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: Delivered
      }[] = []

      const plant1 = createTestPlant({ id: 'plant-1', name: 'Monstera' })

      const notifications = [
        createTestNotification({
          id: 'water-1',
          type: 'watering_reminder',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-1',
          plantId: 'plant-1',
        }),
        createTestNotification({
          id: 'mist-1',
          type: 'misting_reminder',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-1',
          plantId: 'plant-1',
        }),
      ]

      await runPollAndEnqueue(
        notifications,
        [defaultUser],
        (topic, message) => enqueuedMessages.push({ topic, message }),
        [plant1]
      )

      expect(enqueuedMessages).toHaveLength(1)
      const [only] = enqueuedMessages
      expect(only?.topic).toBe('watering_reminder')
      // One plant, one id — the app's single-plant deep link still resolves.
      expect(only?.message.payload.plantIds).toEqual(['plant-1'])
      expect(only?.message.push?.title).toBe(
        '🌱 Your Monstera needs care today'
      )
      expect(only?.message.push?.body).toBe(
        'Watering and misting are due today.'
      )
      const queuedText = [
        'queued',
        '🌱 Your Monstera needs care today',
        'Watering and misting are due today.',
      ]
      expect(
        Arr.map(notifications, (row) => [row.status, row.title, row.body])
      ).toEqual([queuedText, queuedText])
      expect(
        Arr.map(only?.message.rows ?? [], (row) => [row.status, row.title])
      ).toEqual([
        ['sent', '🌱 Your Monstera needs care today'],
        ['sent', '🌱 Your Monstera needs care today'],
      ])
    })
  })

  describe('plant_anniversary grouping', () => {
    it('should merge multiple plant anniversaries for the same user into one push', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: Delivered
      }[] = []

      const plant1 = createTestPlant({ id: 'plant-1', name: 'Monstera' })
      const plant2 = createTestPlant({ id: 'plant-2', name: 'Pothos' })
      const plant3 = createTestPlant({ id: 'plant-3', name: 'Fern' })

      const scheduledAt = new Date(Date.now() - 60000)

      const notifications = [
        createTestNotification({
          id: 'ann-1',
          type: 'plant_anniversary',
          status: 'pending',
          title: '🎂 Happy 1 month!',
          body: "You've been caring for Monstera since ...",
          scheduledAt,
          userId: 'user-1',
          plantId: 'plant-1',
        }),
        createTestNotification({
          id: 'ann-2',
          type: 'plant_anniversary',
          status: 'pending',
          title: '🎂 Happy 3 months!',
          body: "You've been caring for Pothos since ...",
          scheduledAt,
          userId: 'user-1',
          plantId: 'plant-2',
        }),
        createTestNotification({
          id: 'ann-3',
          type: 'plant_anniversary',
          status: 'pending',
          title: '🎂 Happy 6 months!',
          body: "You've been caring for Fern since ...",
          scheduledAt,
          userId: 'user-1',
          plantId: 'plant-3',
        }),
      ]

      await runPollAndEnqueue(
        notifications,
        [defaultUser],
        (topic, message) => enqueuedMessages.push({ topic, message }),
        [plant1, plant2, plant3]
      )

      expect(enqueuedMessages).toHaveLength(1)
      expect(enqueuedMessages[0]?.topic).toBe('plant_anniversary')
      expect(enqueuedMessages[0]?.message.payload.notificationIds).toEqual([
        'ann-1',
        'ann-2',
        'ann-3',
      ])
      expect(enqueuedMessages[0]?.message.payload.plantIds).toEqual([
        'plant-1',
        'plant-2',
        'plant-3',
      ])
      expect(enqueuedMessages[0]?.message.push?.title).toBe(
        '🎂 3 plant anniversaries today!'
      )
      expect(enqueuedMessages[0]?.message.push?.body).toContain('Monstera')
      expect(enqueuedMessages[0]?.message.push?.body).toContain('Pothos')
      expect(enqueuedMessages[0]?.message.push?.body).toContain('Fern')
    })

    it('should pass through DB title/body for a single plant anniversary', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: Delivered
      }[] = []

      const plant1 = createTestPlant({ id: 'plant-1', name: 'Monstera' })

      const notification = createTestNotification({
        id: 'ann-single',
        type: 'plant_anniversary',
        status: 'pending',
        title: '🎂 Happy 1 month!',
        body: "You've been caring for Monstera since Jan 1, 2026. Keep it up!",
        scheduledAt: new Date(Date.now() - 60000),
        userId: 'user-1',
        plantId: 'plant-1',
      })

      await runPollAndEnqueue(
        [notification],
        [defaultUser],
        (topic, message) => enqueuedMessages.push({ topic, message }),
        [plant1]
      )

      expect(enqueuedMessages).toHaveLength(1)
      expect(enqueuedMessages[0]?.topic).toBe('plant_anniversary')
      expect(enqueuedMessages[0]?.message.push?.title).toBe('🎂 Happy 1 month!')
      expect(enqueuedMessages[0]?.message.push?.body).toBe(
        "You've been caring for Monstera since Jan 1, 2026. Keep it up!"
      )
    })
  })

  describe('overdue_reminder grouping', () => {
    it('should recognize overdue_reminder as care reminder and group by user', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: Delivered
      }[] = []

      const plant1 = createTestPlant({ id: 'plant-1', name: 'Monstera' })
      const plant2 = createTestPlant({ id: 'plant-2', name: 'Fern' })

      const notifications = [
        createTestNotification({
          id: 'overdue-1',
          type: 'overdue_reminder',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-1',
          plantId: 'plant-1',
        }),
        createTestNotification({
          id: 'overdue-2',
          type: 'overdue_reminder',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-1',
          plantId: 'plant-2',
        }),
      ]

      await runPollAndEnqueue(
        notifications,
        [defaultUser],
        (topic, message) => enqueuedMessages.push({ topic, message }),
        [plant1, plant2],
        [overdueSchedule('plant-1'), overdueSchedule('plant-2')]
      )

      expect(enqueuedMessages).toHaveLength(1)
      expect(enqueuedMessages[0]?.topic).toBe('overdue_reminder')
      expect(enqueuedMessages[0]?.message.payload.notificationIds).toEqual([
        'overdue-1',
        'overdue-2',
      ])
      expect(enqueuedMessages[0]?.message.push?.title).toBe(
        '⚠️ 2 plants need your attention'
      )
    })
  })

  describe('buildNotificationContent', () => {
    it('should build single plant watering content', () => {
      const result = buildNotificationContent(
        'watering_reminder',
        ['Monstera'],
        'en'
      )
      expect(result.title).toBe('💧 Your Monstera is thirsty')
      expect(result.body).toBe('Time to give your Monstera a drink today.')
    })

    it('should build plural watering title', () => {
      const result = buildNotificationContent(
        'watering_reminder',
        ['Monstera', 'Pothos'],
        'en'
      )
      expect(result.title).toBe('💧 2 plants are thirsty')
      expect(result.body).toBe('Monstera, Pothos')
    })

    it('should handle exactly 5 plant names without truncation', () => {
      const names = ['Monstera', 'Pothos', 'Fern', 'Cactus', 'Aloe']
      const result = buildNotificationContent('watering_reminder', names, 'en')
      expect(result.body).toBe('Monstera, Pothos, Fern, Cactus, Aloe')
    })
  })

  describe('DND safety net in pollAndEnqueue', () => {
    it("reads a user's DND bounds once however many of their rows the poll claims", async () => {
      const warnings: unknown[] = []
      const capture = Logger.make(({ logLevel, message }) => {
        if (logLevel === 'Warn') warnings.push(message)
      })
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-06-15T23:00:00.000Z'))
      const user = createTestUser({
        id: 'user-1',
        doNotDisturb: true,
        careReminders: true,
        timezone: ZoneName.make('UTC'),
        doNotDisturbStart: '22:00',
        doNotDisturbEnd: '25:99',
      })
      const notifications = [
        createTestNotification({
          id: 'n-1',
          type: 'watering_reminder',
          status: 'pending',
          scheduledAt: new Date('2026-06-15T22:30:00.000Z'),
          userId: 'user-1',
        }),
        createTestNotification({
          id: 'n-2',
          type: 'misting_reminder',
          status: 'pending',
          scheduledAt: new Date('2026-06-15T22:40:00.000Z'),
          userId: 'user-1',
        }),
      ]

      try {
        await Effect.runPromise(
          pollAndEnqueue.pipe(
            Effect.provide(
              Layer.mergeAll(
                MockSqlClientLive,
                notificationMocks(notifications).delivery,
                createMockMessageQueue({}),
                GateMocksLive,
                createMockUserRepository([user]),
                createMockPlantRepository({ plants: [] }),
                Logger.layer([capture])
              )
            )
          )
        )
      } finally {
        vi.useRealTimers()
      }

      expect(warnings).toEqual([
        [
          'Invalid DND bound, using the default',
          { rejected: '25:99', fallback: '07:00' },
        ],
      ])
      expect(notifications.map((n) => [n.status, n.scheduledAt])).toEqual([
        ['pending', new Date('2026-06-16T07:00:00.000Z')],
        ['pending', new Date('2026-06-16T07:00:00.000Z')],
      ])
    })
  })

  describe('dead plants', () => {
    it('drops only the dead plant from a mixed care batch', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: QueueMessage
      }[] = []
      const deadPlant = createTestPlant({
        id: 'plant-dead',
        name: 'Gone Fern',
        userId: 'user-1',
        diedAt: new Date('2026-01-01'),
      })
      const livingPlant = createTestPlant({
        id: 'plant-alive',
        name: 'Happy Pothos',
        userId: 'user-1',
      })
      const notifications = [
        createTestNotification({
          id: 'pending-dead',
          type: 'watering_reminder',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-1',
          plantId: 'plant-dead',
        }),
        createTestNotification({
          id: 'pending-alive',
          type: 'watering_reminder',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-1',
          plantId: 'plant-alive',
        }),
      ]

      await runPollAndEnqueue(
        notifications,
        [defaultUser],
        (topic, message) => enqueuedMessages.push({ topic, message }),
        [deadPlant, livingPlant]
      )

      expect(enqueuedMessages).toHaveLength(1)
      expect(enqueuedMessages[0]?.message.payload.plantIds).toEqual([
        'plant-alive',
      ])
      expect(enqueuedMessages[0]?.message.payload.notificationIds).toEqual([
        'pending-alive',
      ])
    })
  })

  describe('row claims', () => {
    const dueNotification = (overrides: Partial<Notification> = {}) =>
      createTestNotification({
        type: 'watering_reminder',
        status: 'pending',
        scheduledAt: new Date(Date.now() - 60000),
        userId: 'user-1',
        plantId: 'plant-1',
        ...overrides,
      })
    const plant = createTestPlant({ id: 'plant-1', name: 'Monstera' })

    it('moves a row to queued before its message is enqueued', async () => {
      const notification = dueNotification({ id: 'claim-1' })
      const statusAtEnqueue: string[] = []

      await runPollAndEnqueue(
        [notification],
        [defaultUser],
        () => statusAtEnqueue.push(notification.status),
        [plant]
      )

      expect(statusAtEnqueue).toEqual(['queued'])
      expect(notification.status).toBe('queued')
    })

    it('deletes rows the recipient opted out of instead of leaving them pending', async () => {
      const notifications = [
        dueNotification({ id: 'care-off', type: 'watering_reminder' }),
        dueNotification({
          id: 'tips-off',
          type: 'daily_tip',
          plantId: undefined,
        }),
      ]
      const user = createTestUser({
        id: 'user-1',
        careReminders: false,
        tips: false,
        doNotDisturb: false,
        timezone: ZoneName.make('UTC'),
      })

      await runPollAndEnqueue(notifications, [user], undefined, [plant])

      expect(notifications).toHaveLength(0)
    })

    it('releases claimed rows when the queue rejects the message', async () => {
      const notification = dueNotification({ id: 'release-1' })

      await Effect.runPromise(
        pollAndEnqueue.pipe(
          Effect.provide(
            Layer.mergeAll(
              MockSqlClientLive,
              notificationMocks([notification]).delivery,
              createMockMessageQueue({
                enqueueFailure: new QueueOperationError({
                  message: 'redis down',
                }),
              }),
              GateMocksLive,
              createMockUserRepository([defaultUser]),
              createMockPlantRepository({ plants: [plant] })
            )
          ),
          Effect.provideService(References.MinimumLogLevel, 'None')
        )
      )

      expect(notification.status).toBe('pending')
    })
  })
})
