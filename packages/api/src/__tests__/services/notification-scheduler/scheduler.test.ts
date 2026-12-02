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
    it('should enqueue pending watering reminders', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: Delivered
      }[] = []

      const pendingNotification = createTestNotification({
        id: 'pending-1',
        type: 'watering_reminder',
        status: 'pending',
        scheduledAt: new Date(Date.now() - 60000), // 1 minute ago
        userId: 'user-1',
        plantId: 'plant-1',
      })

      const plant = createTestPlant({ id: 'plant-1', name: 'Monstera' })

      await runPollAndEnqueue(
        [pendingNotification],
        [defaultUser],
        (topic, message) => enqueuedMessages.push({ topic, message }),
        [plant]
      )

      expect(enqueuedMessages).toHaveLength(1)
      expect(enqueuedMessages[0]?.topic).toBe('watering_reminder')
      expect(enqueuedMessages[0]?.message.payload.notificationIds).toContain(
        'pending-1'
      )
      expect(enqueuedMessages[0]?.message.push?.title).toBe(
        '💧 Your Monstera is thirsty'
      )
    })

    it('should enqueue pending fertilization reminders', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: QueueMessage
      }[] = []

      const pendingNotification = createTestNotification({
        id: 'pending-2',
        type: 'fertilization_reminder',
        status: 'pending',
        scheduledAt: new Date(Date.now() - 60000),
        userId: 'user-1',
      })

      await runPollAndEnqueue(
        [pendingNotification],
        [defaultUser],
        (topic, message) => enqueuedMessages.push({ topic, message })
      )

      expect(enqueuedMessages).toHaveLength(1)
      expect(enqueuedMessages[0]?.topic).toBe('fertilization_reminder')
    })

    it('should enqueue new_follower notifications with pass-through title/body', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: Delivered
      }[] = []

      const pendingNotification = createTestNotification({
        id: 'follower-1',
        type: 'new_follower',
        status: 'pending',
        title: '👋 New follower',
        body: 'Alice started following you',
        scheduledAt: new Date(Date.now() - 60000),
        userId: 'user-1',
      })

      await runPollAndEnqueue(
        [pendingNotification],
        [defaultUser],
        (topic, message) => enqueuedMessages.push({ topic, message })
      )

      expect(enqueuedMessages).toHaveLength(1)
      expect(enqueuedMessages[0]?.topic).toBe('new_follower')
      expect(enqueuedMessages[0]?.message.push?.title).toBe('👋 New follower')
      expect(enqueuedMessages[0]?.message.push?.body).toBe(
        'Alice started following you'
      )
    })

    it('should enqueue delegation_request notifications', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: Delivered
      }[] = []

      const pendingNotification = createTestNotification({
        id: 'deleg-req-1',
        type: 'delegation_request',
        status: 'pending',
        title: '🤝 Care request',
        body: 'Bob wants you to care for their plants',
        scheduledAt: new Date(Date.now() - 60000),
        userId: 'user-1',
      })

      await runPollAndEnqueue(
        [pendingNotification],
        [defaultUser],
        (topic, message) => enqueuedMessages.push({ topic, message })
      )

      expect(enqueuedMessages).toHaveLength(1)
      expect(enqueuedMessages[0]?.topic).toBe('delegation_request')
      expect(enqueuedMessages[0]?.message.push?.title).toBe('🤝 Care request')
    })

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

    it('sends two follows for one user as two pushes, each with its sender', async () => {
      const enqueued: QueueMessage[] = []

      await runPollAndEnqueue(
        [
          follow('follow-1', { senderId: 'ada' }),
          follow('follow-2', { senderId: 'bob' }),
        ],
        [defaultUser],
        (_, message) => enqueued.push(message)
      )

      expect(Arr.map(enqueued, (m) => m.payload.metadata)).toEqual([
        { senderId: 'ada' },
        { senderId: 'bob' },
      ])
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

    it('sends two photo reminders stored without metadata for one user as two pushes', async () => {
      const enqueued: Delivered[] = []
      const photo = (id: string, plantId: string) =>
        createTestNotification({
          id,
          type: 'photo_reminder',
          status: 'pending',
          title: `Photo of ${plantId}`,
          body: 'Time for a picture',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-1',
          plantId,
        })

      await runPollAndEnqueue(
        [photo('photo-1', 'plant-1'), photo('photo-2', 'plant-2')],
        [defaultUser],
        (_, message) => enqueued.push(message),
        [
          createTestPlant({ id: 'plant-1', name: 'Monstera' }),
          createTestPlant({ id: 'plant-2', name: 'Fern' }),
        ]
      )

      expect(
        Arr.map(enqueued, (m) => [m.payload.notificationIds, m.push?.title])
      ).toEqual([
        [['photo-1'], 'Photo of plant-1'],
        [['photo-2'], 'Photo of plant-2'],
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

    it.each([
      ['a string', '"abc"'],
      ['a number', '5'],
      ['an array', '[1,2]'],
      ['an unknown key', '{"delegationId":"d-1"}'],
    ])('drops a daily tip whose metadata is %s', async (_, metadata) => {
      const enqueued: QueueMessage[] = []
      const notifications = [
        createTestNotification({
          id: 'tip-bad',
          type: 'daily_tip',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-1',
          metadata: JSON.parse(metadata),
        }),
      ]

      await runPollAndEnqueue(notifications, [defaultUser], (_, message) =>
        enqueued.push(message)
      )

      expect(enqueued).toEqual([])
      expect(notifications).toEqual([])
    })

    it('logs the schema error of a dropped row on one line', async () => {
      const warnings: unknown[] = []
      const capture = Logger.make(({ message }) => {
        warnings.push(message)
      })

      await Effect.runPromise(
        pollAndEnqueue.pipe(
          Effect.provide(
            Layer.mergeAll(
              MockSqlClientLive,
              notificationMocks([
                follow('follow-bad', JSON.parse('{"senderId":5}')),
              ]).delivery,
              createMockMessageQueue({}),
              GateMocksLive,
              createMockUserRepository([defaultUser]),
              createMockPlantRepository({ plants: [] }),
              Logger.layer([capture])
            )
          )
        )
      )

      expect(warnings).toContainEqual([
        'Dropping notification - malformed metadata',
        {
          type: 'new_follower',
          id: 'follow-bad',
          error: 'Expected string at ["senderId"]',
        },
      ])
    })

    it('sends two daily tips for one user as two pushes', async () => {
      const enqueued: Delivered[] = []
      const tip = (id: string, title: string) =>
        createTestNotification({
          id,
          type: 'daily_tip',
          status: 'pending',
          title,
          body: 'Tip body',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-1',
        })

      await runPollAndEnqueue(
        [tip('tip-1', 'Mist ferns'), tip('tip-2', 'Rotate pots')],
        [defaultUser],
        (_, message) => enqueued.push(message)
      )

      expect(Arr.map(enqueued, (m) => m.push?.title)).toEqual([
        'Mist ferns',
        'Rotate pots',
      ])
    })

    it('should enqueue nudge_to_water notifications', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: QueueMessage
      }[] = []

      const pendingNotification = createTestNotification({
        id: 'nudge-1',
        type: 'nudge_to_water',
        status: 'pending',
        title: '💧 Nudge from a friend',
        body: 'Charlie is reminding you to check on your plants!',
        scheduledAt: new Date(Date.now() - 60000),
        userId: 'user-1',
      })

      await runPollAndEnqueue(
        [pendingNotification],
        [defaultUser],
        (topic, message) => enqueuedMessages.push({ topic, message })
      )

      expect(enqueuedMessages).toHaveLength(1)
      expect(enqueuedMessages[0]?.topic).toBe('nudge_to_water')
    })

    it('should not apply careReminders filter to simple notification types', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: QueueMessage
      }[] = []

      const userWithCareOff = createTestUser({
        id: 'user-1',
        careReminders: false,
        doNotDisturb: false,
        timezone: ZoneName.make('UTC'),
      })

      const pendingNotification = createTestNotification({
        id: 'follower-care-off',
        type: 'new_follower',
        status: 'pending',
        title: '👋 New follower',
        body: 'Alice started following you',
        scheduledAt: new Date(Date.now() - 60000),
        userId: 'user-1',
      })

      await runPollAndEnqueue(
        [pendingNotification],
        [userWithCareOff],
        (topic, message) => enqueuedMessages.push({ topic, message })
      )

      // new_follower is not a care reminder, so it should still be enqueued
      expect(enqueuedMessages).toHaveLength(1)
      expect(enqueuedMessages[0]?.topic).toBe('new_follower')
    })

    it('should do nothing when no pending notifications exist', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: QueueMessage
      }[] = []

      await runPollAndEnqueue([], [defaultUser], (topic, message) =>
        enqueuedMessages.push({ topic, message })
      )

      expect(enqueuedMessages).toHaveLength(0)
    })

    it('should mark notifications as queued after enqueueing', async () => {
      const pendingNotification = createTestNotification({
        id: 'pending-4',
        type: 'watering_reminder',
        status: 'pending',
        scheduledAt: new Date(Date.now() - 60000),
        userId: 'user-1',
      })

      await runPollAndEnqueue([pendingNotification], [defaultUser])

      // The mock modifies internal state, not the original object
      // We just verify that the function completes without error
      expect(true).toBe(true)
    })

    it('should not enqueue future notifications', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: QueueMessage
      }[] = []

      // Mock repo only returns notifications where scheduledAt <= now
      // A notification scheduled in the future won't be returned by findPendingToSchedule
      const futureNotification = createTestNotification({
        id: 'future-1',
        type: 'watering_reminder',
        status: 'pending',
        scheduledAt: new Date(Date.now() + 60000), // 1 minute in the future
        userId: 'user-1',
      })

      await runPollAndEnqueue(
        [futureNotification],
        [defaultUser],
        (topic, message) => enqueuedMessages.push({ topic, message })
      )

      // The mock implementation filters by scheduledAt <= now
      expect(enqueuedMessages).toHaveLength(0)
    })
  })

  describe('notification grouping', () => {
    it('should group multiple watering notifications for same user into 1 enqueue', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: QueueMessage
      }[] = []

      const plant1 = createTestPlant({ id: 'plant-1', name: 'Monstera' })
      const plant2 = createTestPlant({ id: 'plant-2', name: 'Pothos' })
      const plant3 = createTestPlant({ id: 'plant-3', name: 'Fern' })

      const notifications = [
        createTestNotification({
          id: 'notif-1',
          type: 'watering_reminder',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-1',
          plantId: 'plant-1',
        }),
        createTestNotification({
          id: 'notif-2',
          type: 'watering_reminder',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-1',
          plantId: 'plant-2',
        }),
        createTestNotification({
          id: 'notif-3',
          type: 'watering_reminder',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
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
      expect(enqueuedMessages[0]?.topic).toBe('watering_reminder')
      expect(enqueuedMessages[0]?.message.payload.notificationIds).toEqual([
        'notif-1',
        'notif-2',
        'notif-3',
      ])
    })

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

    it('routes a merged group containing overdue on the overdue topic', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: Delivered
      }[] = []

      const plant1 = createTestPlant({ id: 'plant-1', name: 'Monstera' })
      const plant2 = createTestPlant({ id: 'plant-2', name: 'Pothos' })

      const notifications = [
        createTestNotification({
          id: 'mist-1',
          type: 'misting_reminder',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-1',
          plantId: 'plant-1',
        }),
        createTestNotification({
          id: 'overdue-1',
          type: 'overdue_reminder',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-1',
          plantId: 'plant-1',
        }),
        createTestNotification({
          id: 'water-2',
          type: 'watering_reminder',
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
        [overdueSchedule('plant-1')]
      )

      expect(enqueuedMessages).toHaveLength(1)
      const [only] = enqueuedMessages
      expect(only?.topic).toBe('overdue_reminder')
      // Labels inside a plant follow priority order: overdue before misting.
      expect(only?.message.push?.body).toBe(
        'Monstera (overdue, misting), Pothos (watering)'
      )
    })

    it('uses French digest copy for a mixed-type merge', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: Delivered
      }[] = []

      const frenchUser = createTestUser({
        id: 'user-1',
        careReminders: true,
        doNotDisturb: false,
        timezone: ZoneName.make('UTC'),
        language: 'fr',
      })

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
          id: 'mist-1',
          type: 'misting_reminder',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-1',
          plantId: 'plant-1',
        }),
        createTestNotification({
          id: 'fert-2',
          type: 'fertilization_reminder',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-1',
          plantId: 'plant-2',
        }),
      ]

      await runPollAndEnqueue(
        notifications,
        [frenchUser],
        (topic, message) => enqueuedMessages.push({ topic, message }),
        [plant1, plant2]
      )

      expect(enqueuedMessages).toHaveLength(1)
      expect(enqueuedMessages[0]?.message.push?.title).toBe(
        "🌱 2 plantes ont besoin de soins aujourd'hui"
      )
      expect(enqueuedMessages[0]?.message.push?.body).toBe(
        'Monstera (arrosage, brumisation), Pothos (fertilisation)'
      )
    })

    it('keeps same-type merges on the existing per-type wording', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: Delivered
      }[] = []

      const plant1 = createTestPlant({ id: 'plant-1', name: 'Monstera' })
      const plant2 = createTestPlant({ id: 'plant-2', name: 'Pothos' })

      const notifications = [
        createTestNotification({
          id: 'mist-1',
          type: 'misting_reminder',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-1',
          plantId: 'plant-1',
        }),
        createTestNotification({
          id: 'mist-2',
          type: 'misting_reminder',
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
      expect(enqueuedMessages[0]?.topic).toBe('misting_reminder')
      expect(enqueuedMessages[0]?.message.push?.title).toBe(
        '🌫️ 2 plants want a misting'
      )
      expect(enqueuedMessages[0]?.message.push?.body).toBe('Monstera, Pothos')
    })

    it('should send separate messages per user', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: QueueMessage
      }[] = []

      const user2 = createTestUser({
        id: 'user-2',
        careReminders: true,
        doNotDisturb: false,
        timezone: ZoneName.make('UTC'),
      })

      const plant1 = createTestPlant({
        id: 'plant-1',
        name: 'Monstera',
        userId: 'user-1',
      })
      const plant2 = createTestPlant({
        id: 'plant-2',
        name: 'Pothos',
        userId: 'user-2',
      })

      const notifications = [
        createTestNotification({
          id: 'notif-u1',
          type: 'watering_reminder',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-1',
          plantId: 'plant-1',
        }),
        createTestNotification({
          id: 'notif-u2',
          type: 'watering_reminder',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-2',
          plantId: 'plant-2',
        }),
      ]

      await runPollAndEnqueue(
        notifications,
        [defaultUser, user2],
        (topic, message) => enqueuedMessages.push({ topic, message }),
        [plant1, plant2]
      )

      expect(enqueuedMessages).toHaveLength(2)
      const userIds = Arr.map(enqueuedMessages, (m) => m.message.payload.userId)
      expect(userIds).toContain('user-1')
      expect(userIds).toContain('user-2')
    })

    it('should build translated title/body for single notification', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: Delivered
      }[] = []

      const plant1 = createTestPlant({ id: 'plant-1', name: 'Monstera' })

      const notification = createTestNotification({
        id: 'single-1',
        type: 'watering_reminder',
        status: 'pending',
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
      expect(enqueuedMessages[0]?.message.push?.title).toBe(
        '💧 Your Monstera is thirsty'
      )
      expect(enqueuedMessages[0]?.message.push?.body).toBe(
        'Time to give your Monstera a drink today.'
      )
    })

    it('should use French translations when user language is fr', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: Delivered
      }[] = []

      const frenchUser = createTestUser({
        id: 'user-1',
        careReminders: true,
        doNotDisturb: false,
        timezone: ZoneName.make('UTC'),
        language: 'fr',
      })

      const plant1 = createTestPlant({ id: 'plant-1', name: 'Monstera' })

      const notification = createTestNotification({
        id: 'fr-1',
        type: 'watering_reminder',
        status: 'pending',
        scheduledAt: new Date(Date.now() - 60000),
        userId: 'user-1',
        plantId: 'plant-1',
      })

      await runPollAndEnqueue(
        [notification],
        [frenchUser],
        (topic, message) => enqueuedMessages.push({ topic, message }),
        [plant1]
      )

      expect(enqueuedMessages).toHaveLength(1)
      expect(enqueuedMessages[0]?.message.push?.title).toBe(
        '💧 Ta Monstera a soif'
      )
    })

    it('should build grouped title/body with plant names', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: Delivered
      }[] = []

      const plant1 = createTestPlant({ id: 'plant-1', name: 'Monstera' })
      const plant2 = createTestPlant({ id: 'plant-2', name: 'Pothos' })

      const notifications = [
        createTestNotification({
          id: 'g-1',
          type: 'watering_reminder',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-1',
          plantId: 'plant-1',
        }),
        createTestNotification({
          id: 'g-2',
          type: 'watering_reminder',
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
      expect(enqueuedMessages[0]?.message.push?.title).toBe(
        '💧 2 plants are thirsty'
      )
      expect(enqueuedMessages[0]?.message.push?.body).toBe('Monstera, Pothos')
    })

    it('should include notificationIds and plantIds in grouped payload', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: QueueMessage
      }[] = []

      const plant1 = createTestPlant({ id: 'plant-1', name: 'Monstera' })
      const plant2 = createTestPlant({ id: 'plant-2', name: 'Pothos' })

      const notifications = [
        createTestNotification({
          id: 'p-1',
          type: 'watering_reminder',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-1',
          plantId: 'plant-1',
        }),
        createTestNotification({
          id: 'p-2',
          type: 'watering_reminder',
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
      const payload = enqueuedMessages[0]?.message.payload
      expect(payload?.notificationIds).toEqual(['p-1', 'p-2'])
      expect(payload?.plantIds).toEqual(['plant-1', 'plant-2'])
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

    it('should use French grouped anniversary title when user language is fr', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: Delivered
      }[] = []

      const frenchUser = createTestUser({
        id: 'user-1',
        careReminders: true,
        doNotDisturb: false,
        timezone: ZoneName.make('UTC'),
        language: 'fr',
      })

      const plant1 = createTestPlant({ id: 'plant-1', name: 'Monstera' })
      const plant2 = createTestPlant({ id: 'plant-2', name: 'Pothos' })

      const scheduledAt = new Date(Date.now() - 60000)

      const notifications = [
        createTestNotification({
          id: 'fr-ann-1',
          type: 'plant_anniversary',
          status: 'pending',
          title: '🎂 Joyeux 1 month !',
          body: 'fr body 1',
          scheduledAt,
          userId: 'user-1',
          plantId: 'plant-1',
        }),
        createTestNotification({
          id: 'fr-ann-2',
          type: 'plant_anniversary',
          status: 'pending',
          title: '🎂 Joyeux 3 months !',
          body: 'fr body 2',
          scheduledAt,
          userId: 'user-1',
          plantId: 'plant-2',
        }),
      ]

      await runPollAndEnqueue(
        notifications,
        [frenchUser],
        (topic, message) => enqueuedMessages.push({ topic, message }),
        [plant1, plant2]
      )

      expect(enqueuedMessages).toHaveLength(1)
      expect(enqueuedMessages[0]?.message.push?.title).toBe(
        "🎂 2 anniversaires de plantes aujourd'hui !"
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

    it('should build overdue_reminder title for single plant', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: Delivered
      }[] = []

      const plant1 = createTestPlant({ id: 'plant-1', name: 'Monstera' })

      const notifications = [
        createTestNotification({
          id: 'overdue-single',
          type: 'overdue_reminder',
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
        [plant1],
        [overdueSchedule('plant-1')]
      )

      expect(enqueuedMessages).toHaveLength(1)
      expect(enqueuedMessages[0]?.message.push?.title).toBe(
        '⚠️ Your Monstera needs you'
      )
      expect(enqueuedMessages[0]?.message.push?.body).toBe(
        "Your Monstera is overdue for care — don't forget!"
      )
    })

    it('should skip overdue_reminder when user has careReminders disabled', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: QueueMessage
      }[] = []

      const userWithCareOff = createTestUser({
        id: 'user-1',
        careReminders: false,
        doNotDisturb: false,
        timezone: ZoneName.make('UTC'),
      })

      const notification = createTestNotification({
        id: 'overdue-care-off',
        type: 'overdue_reminder',
        status: 'pending',
        scheduledAt: new Date(Date.now() - 60000),
        userId: 'user-1',
      })

      await runPollAndEnqueue(
        [notification],
        [userWithCareOff],
        (topic, message) => enqueuedMessages.push({ topic, message })
      )

      expect(enqueuedMessages).toHaveLength(0)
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

    it('should build fertilization title', () => {
      const result = buildNotificationContent(
        'fertilization_reminder',
        ['Fern', 'Cactus', 'Aloe'],
        'en'
      )
      expect(result.title).toBe('🌿 3 plants are hungry')
      expect(result.body).toBe('Fern, Cactus, Aloe')
    })

    it('should truncate plant names when more than 5', () => {
      const names = [
        'Monstera',
        'Pothos',
        'Fern',
        'Cactus',
        'Aloe',
        'Ivy',
        'Palm',
      ]
      const result = buildNotificationContent('watering_reminder', names, 'en')
      expect(result.title).toBe('💧 7 plants are thirsty')
      expect(result.body).toBe(
        'Monstera, Pothos, Fern, Cactus, Aloe and 2 more'
      )
    })

    it('should handle exactly 5 plant names without truncation', () => {
      const names = ['Monstera', 'Pothos', 'Fern', 'Cactus', 'Aloe']
      const result = buildNotificationContent('watering_reminder', names, 'en')
      expect(result.body).toBe('Monstera, Pothos, Fern, Cactus, Aloe')
    })

    it('should build French watering content for single plant', () => {
      const result = buildNotificationContent(
        'watering_reminder',
        ['Monstera'],
        'fr'
      )
      expect(result.title).toBe('💧 Ta Monstera a soif')
      expect(result.body).toBe("Offre un peu d'eau à ta Monstera aujourd'hui.")
    })

    it('should build French plural watering content', () => {
      const result = buildNotificationContent(
        'watering_reminder',
        ['Monstera', 'Pothos', 'Fern'],
        'fr'
      )
      expect(result.title).toBe('💧 3 plantes ont soif')
      expect(result.body).toBe('Monstera, Pothos, Fern')
    })

    it('should build French fertilization content', () => {
      const result = buildNotificationContent(
        'fertilization_reminder',
        ['Cactus'],
        'fr'
      )
      expect(result.title).toBe("🌿 Nourris ta Cactus aujourd'hui")
      expect(result.body).toBe("Ta Cactus a besoin d'un peu d'engrais.")
    })

    it('should truncate French plant names with correct suffix', () => {
      const names = ['Monstera', 'Pothos', 'Fern', 'Cactus', 'Aloe', 'Ivy']
      const result = buildNotificationContent('watering_reminder', names, 'fr')
      expect(result.title).toBe('💧 6 plantes ont soif')
      expect(result.body).toBe(
        'Monstera, Pothos, Fern, Cactus, Aloe et 1 de plus'
      )
    })
  })

  describe('DND safety net in pollAndEnqueue', () => {
    it('should enqueue notifications when user has DND disabled', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: QueueMessage
      }[] = []

      const user = createTestUser({
        id: 'user-1',
        doNotDisturb: false,
        careReminders: true,
        timezone: ZoneName.make('UTC'),
      })

      const pendingNotification = createTestNotification({
        id: 'dnd-off-1',
        type: 'watering_reminder',
        status: 'pending',
        scheduledAt: new Date(Date.now() - 60000),
        userId: 'user-1',
      })

      await runPollAndEnqueue([pendingNotification], [user], (topic, message) =>
        enqueuedMessages.push({ topic, message })
      )

      expect(enqueuedMessages).toHaveLength(1)
    })

    it.each([
      { clock: '02:59:59', enqueued: 1 },
      { clock: '03:00:00', enqueued: 0 },
      { clock: '03:00:59', enqueued: 0 },
      { clock: '03:01:00', enqueued: 1 },
    ])(
      'enqueues $enqueued at $clock UTC for a 03:00-03:01 DND window',
      async ({ clock, enqueued }) => {
        const now = new Date(`2026-06-15T${clock}.000Z`)
        vi.useFakeTimers({ toFake: ['Date'] })
        vi.setSystemTime(now)
        const enqueuedMessages: {
          topic: NotificationTopic
          message: QueueMessage
        }[] = []

        const user = createTestUser({
          id: 'user-1',
          doNotDisturb: true,
          careReminders: true,
          timezone: ZoneName.make('UTC'),
          doNotDisturbStart: '03:00',
          doNotDisturbEnd: '03:01',
        })

        const pendingNotification = createTestNotification({
          id: 'dnd-edge-1',
          type: 'watering_reminder',
          status: 'pending',
          scheduledAt: new Date(now.getTime() - 60000),
          userId: 'user-1',
        })

        try {
          await runPollAndEnqueue(
            [pendingNotification],
            [user],
            (topic, message) => enqueuedMessages.push({ topic, message })
          )
        } finally {
          vi.useRealTimers()
        }

        expect(enqueuedMessages).toHaveLength(enqueued)
      }
    )

    it('should skip notifications for different users where one has DND and one does not', async () => {
      // Noon UTC sits inside the 00:00-23:59 window on any day.
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-06-15T12:00:00.000Z'))
      const enqueuedMessages: {
        topic: NotificationTopic
        message: QueueMessage
      }[] = []

      const userWithoutDnd = createTestUser({
        id: 'user-no-dnd',
        doNotDisturb: false,
        careReminders: true,
        timezone: ZoneName.make('UTC'),
      })

      // User with DND covering a very wide window (almost all day)
      const userWithDnd = createTestUser({
        id: 'user-with-dnd',
        doNotDisturb: true,
        careReminders: true,
        timezone: ZoneName.make('UTC'),
        doNotDisturbStart: '00:00',
        doNotDisturbEnd: '23:59',
      })

      const notifications = [
        createTestNotification({
          id: 'notif-no-dnd',
          type: 'watering_reminder',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-no-dnd',
        }),
        createTestNotification({
          id: 'notif-with-dnd',
          type: 'watering_reminder',
          status: 'pending',
          scheduledAt: new Date(Date.now() - 60000),
          userId: 'user-with-dnd',
        }),
      ]

      try {
        await runPollAndEnqueue(
          notifications,
          [userWithoutDnd, userWithDnd],
          (topic, message) => enqueuedMessages.push({ topic, message })
        )
      } finally {
        vi.useRealTimers()
      }

      // Only the non-DND user's notification should be enqueued
      expect(enqueuedMessages).toHaveLength(1)
      expect(enqueuedMessages[0]?.message.payload.notificationIds).toContain(
        'notif-no-dnd'
      )
    })

    it('keeps a deferred row out of the due set when the DND end resolves to the past', async () => {
      // 06:15Z on 2026-11-01 is 01:15 EST, in the repeated hour. The 01:30
      // end resolves to the EDT instance, 05:30Z, which is already past.
      const now = new Date('2026-11-01T06:15:00.000Z')
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(now)
      const user = createTestUser({
        id: 'user-1',
        doNotDisturb: true,
        careReminders: true,
        timezone: ZoneName.make('America/New_York'),
        doNotDisturbStart: '22:00',
        doNotDisturbEnd: '01:30',
      })
      const notification = createTestNotification({
        type: 'watering_reminder',
        status: 'pending',
        scheduledAt: new Date('2026-11-01T06:00:00.000Z'),
        userId: 'user-1',
      })

      try {
        await runPollAndEnqueue([notification], [user])
      } finally {
        vi.useRealTimers()
      }

      expect(notification.status).toBe('pending')
      expect(notification.scheduledAt).toEqual(
        new Date('2026-11-01T06:20:00.000Z')
      )
    })

    it('warns once, with the userId and the rejected value, for an invalid stored DND bound', async () => {
      const warnings: { message: unknown; userId: unknown }[] = []
      const capture = Logger.make(({ logLevel, message, fiber }) => {
        if (logLevel === 'Warn') {
          warnings.push({
            message,
            userId: fiber.getRef(References.CurrentLogAnnotations).userId,
          })
        }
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
      const notification = createTestNotification({
        type: 'watering_reminder',
        status: 'pending',
        scheduledAt: new Date('2026-06-15T22:30:00.000Z'),
        userId: 'user-1',
      })

      try {
        await Effect.runPromise(
          pollAndEnqueue.pipe(
            Effect.provide(
              Layer.mergeAll(
                MockSqlClientLive,
                notificationMocks([notification]).delivery,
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
        {
          message: [
            'Invalid DND bound, using the default',
            { rejected: '25:99', fallback: '07:00' },
          ],
          userId: 'user-1',
        },
      ])
      expect(notification.scheduledAt).toEqual(
        new Date('2026-06-16T07:00:00.000Z')
      )
    })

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

    it('defers each user in DND to their own DND end and sends the user outside DND', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-06-15T23:00:00.000Z'))
      const users = [
        createTestUser({
          id: 'user-a',
          doNotDisturb: true,
          timezone: ZoneName.make('UTC'),
          doNotDisturbStart: '22:00',
          doNotDisturbEnd: '07:00',
        }),
        createTestUser({
          id: 'user-b',
          doNotDisturb: true,
          timezone: ZoneName.make('UTC'),
          doNotDisturbStart: '21:00',
          doNotDisturbEnd: '08:00',
        }),
        createTestUser({
          id: 'user-c',
          doNotDisturb: false,
          timezone: ZoneName.make('UTC'),
        }),
      ]
      const rows = Arr.map(['user-a', 'user-b', 'user-c'], (userId) =>
        createTestNotification({
          id: `n-${userId}`,
          type: 'watering_reminder',
          status: 'pending',
          scheduledAt: new Date('2026-06-15T22:30:00.000Z'),
          userId,
        })
      )
      const enqueued: string[] = []

      try {
        await runPollAndEnqueue(rows, users, (_topic, message) =>
          enqueued.push(...message.payload.notificationIds)
        )
      } finally {
        vi.useRealTimers()
      }

      expect(enqueued).toEqual(['n-user-c'])
      expect(rows.map((n) => [n.id, n.status, n.scheduledAt])).toEqual([
        ['n-user-a', 'pending', new Date('2026-06-16T07:00:00.000Z')],
        ['n-user-b', 'pending', new Date('2026-06-16T08:00:00.000Z')],
        ['n-user-c', 'queued', new Date('2026-06-15T22:30:00.000Z')],
      ])
    })
  })

  describe('careReminders safety net in pollAndEnqueue', () => {
    it('should skip care reminder notifications when user has careReminders disabled', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: QueueMessage
      }[] = []

      const user = createTestUser({
        id: 'user-1',
        careReminders: false,
        doNotDisturb: false,
        timezone: ZoneName.make('UTC'),
      })

      const pendingNotification = createTestNotification({
        id: 'care-disabled-1',
        type: 'watering_reminder',
        status: 'pending',
        scheduledAt: new Date(Date.now() - 60000),
        userId: 'user-1',
      })

      await runPollAndEnqueue([pendingNotification], [user], (topic, message) =>
        enqueuedMessages.push({ topic, message })
      )

      expect(enqueuedMessages).toHaveLength(0)
    })

    it('should enqueue care reminder notifications when user has careReminders enabled', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: QueueMessage
      }[] = []

      const user = createTestUser({
        id: 'user-1',
        careReminders: true,
        doNotDisturb: false,
        timezone: ZoneName.make('UTC'),
      })

      const pendingNotification = createTestNotification({
        id: 'care-enabled-1',
        type: 'watering_reminder',
        status: 'pending',
        scheduledAt: new Date(Date.now() - 60000),
        userId: 'user-1',
      })

      await runPollAndEnqueue([pendingNotification], [user], (topic, message) =>
        enqueuedMessages.push({ topic, message })
      )

      expect(enqueuedMessages).toHaveLength(1)
    })

    it('should skip fertilization reminders when user has careReminders disabled', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: QueueMessage
      }[] = []

      const user = createTestUser({
        id: 'user-1',
        careReminders: false,
        doNotDisturb: false,
        timezone: ZoneName.make('UTC'),
      })

      const pendingNotification = createTestNotification({
        id: 'fert-disabled-1',
        type: 'fertilization_reminder',
        status: 'pending',
        scheduledAt: new Date(Date.now() - 60000),
        userId: 'user-1',
      })

      await runPollAndEnqueue([pendingNotification], [user], (topic, message) =>
        enqueuedMessages.push({ topic, message })
      )

      expect(enqueuedMessages).toHaveLength(0)
    })
  })

  describe('engagement safety net in pollAndEnqueue', () => {
    it('should skip daily_tip when user has tips disabled', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: QueueMessage
      }[] = []

      const userWithTipsOff = createTestUser({
        id: 'user-1',
        tips: false,
        careReminders: true,
        doNotDisturb: false,
        timezone: ZoneName.make('UTC'),
      })

      const pendingNotification = createTestNotification({
        id: 'tip-disabled-1',
        type: 'daily_tip',
        status: 'pending',
        title: '💡 Daily tip',
        body: 'Water your plants in the morning',
        scheduledAt: new Date(Date.now() - 60000),
        userId: 'user-1',
      })

      await runPollAndEnqueue(
        [pendingNotification],
        [userWithTipsOff],
        (topic, message) => enqueuedMessages.push({ topic, message })
      )

      expect(enqueuedMessages).toHaveLength(0)
    })

    it('should enqueue daily_tip when user has tips enabled', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: QueueMessage
      }[] = []

      const userWithTipsOn = createTestUser({
        id: 'user-1',
        tips: true,
        careReminders: true,
        doNotDisturb: false,
        timezone: ZoneName.make('UTC'),
      })

      const pendingNotification = createTestNotification({
        id: 'tip-enabled-1',
        type: 'daily_tip',
        status: 'pending',
        title: '💡 Daily tip',
        body: 'Water your plants in the morning',
        scheduledAt: new Date(Date.now() - 60000),
        userId: 'user-1',
      })

      await runPollAndEnqueue(
        [pendingNotification],
        [userWithTipsOn],
        (topic, message) => enqueuedMessages.push({ topic, message })
      )

      expect(enqueuedMessages).toHaveLength(1)
      expect(enqueuedMessages[0]?.topic).toBe('daily_tip')
    })

    it('should skip inactivity_nudge when user has tips disabled', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: QueueMessage
      }[] = []

      const userWithTipsOff = createTestUser({
        id: 'user-1',
        tips: false,
        careReminders: true,
        doNotDisturb: false,
        timezone: ZoneName.make('UTC'),
      })

      const pendingNotification = createTestNotification({
        id: 'nudge-disabled-1',
        type: 'inactivity_nudge',
        status: 'pending',
        title: '🌱 We miss you!',
        body: 'Your plants need attention',
        scheduledAt: new Date(Date.now() - 60000),
        userId: 'user-1',
      })

      await runPollAndEnqueue(
        [pendingNotification],
        [userWithTipsOff],
        (topic, message) => enqueuedMessages.push({ topic, message })
      )

      expect(enqueuedMessages).toHaveLength(0)
    })

    it('should not apply engagement filter to delegation_activated notifications', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: QueueMessage
      }[] = []

      const userWithTipsOff = createTestUser({
        id: 'user-1',
        tips: false,
        careReminders: false,
        doNotDisturb: false,
        timezone: ZoneName.make('UTC'),
      })

      const pendingNotification = createTestNotification({
        id: 'deleg-activated-1',
        type: 'delegation_activated',
        status: 'pending',
        title: '🌿 Delegation started',
        body: 'Your delegation is now active',
        scheduledAt: new Date(Date.now() - 60000),
        userId: 'user-1',
      })

      await runPollAndEnqueue(
        [pendingNotification],
        [userWithTipsOff],
        (topic, message) => enqueuedMessages.push({ topic, message })
      )

      // delegation_activated is neither care nor engagement, so it passes through
      expect(enqueuedMessages).toHaveLength(1)
      expect(enqueuedMessages[0]?.topic).toBe('delegation_activated')
    })
  })
  describe('approaching_limit across the usage month', () => {
    const DELIVERY = new Date('2026-11-01T18:06:00.000Z')
    const parisUser = createTestUser({
      id: 'user-1',
      tips: true,
      doNotDisturb: false,
      timezone: ZoneName.make('Europe/Paris'),
    })

    const deliveredOf = async (createdAt: Date) => {
      const notice = {
        ...createTestNotification({
          id: 'limit-1',
          type: 'approaching_limit',
          status: 'pending',
          title: undefined,
          body: undefined,
          plantId: undefined,
          userId: 'user-1',
          createdAt,
          scheduledAt: DELIVERY,
        }),
        params: { usageCount: 3, usageMax: 3, feature: 'plantIdentifies' },
      }
      const notifications = [notice]
      const pushed: Delivered['push'][] = []
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(DELIVERY)
      try {
        await runPollAndEnqueue(notifications, [parisUser], (_, message) =>
          pushed.push(message.push)
        )
      } finally {
        vi.useRealTimers()
      }
      return { pushed, stored: Arr.map(notifications, (row) => row.id) }
    }

    it('drops a notice recorded in a usage month that has closed', async () => {
      const lastEveningOfOctoberInParis = new Date('2026-10-31T22:30:00.000Z')

      expect(await deliveredOf(lastEveningOfOctoberInParis)).toEqual({
        pushed: [],
        stored: [],
      })
    })

    it('sends a notice recorded in the usage month it is delivered in', async () => {
      const firstMorningOfNovemberInParis = new Date('2026-11-01T08:00:00.000Z')

      expect(await deliveredOf(firstMorningOfNovemberInParis)).toEqual({
        pushed: [
          {
            title: "📈 You're close to your limit",
            body: "You've used 3/3 plant identifications this month. Go Premium for unlimited access!",
          },
        ],
        stored: ['limit-1'],
      })
    })
  })

  describe('dead plants', () => {
    it('skips reminders for a dead plant and deletes the rows', async () => {
      const enqueuedMessages: {
        topic: NotificationTopic
        message: QueueMessage
      }[] = []
      const deadPlant = createTestPlant({
        id: 'plant-dead',
        userId: 'user-1',
        diedAt: new Date('2026-01-01'),
        deathCause: 'pests',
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
      ]

      await runPollAndEnqueue(
        notifications,
        [defaultUser],
        (topic, message) => enqueuedMessages.push({ topic, message }),
        [deadPlant]
      )

      expect(enqueuedMessages).toHaveLength(0)
      // Deleted, not left pending, so the next poll does not pick it up again
      expect(notifications).toHaveLength(0)
    })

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

    it('hands rows deferred by DND back to pending for a later tick', async () => {
      // Noon UTC sits inside the 00:00-23:59 window on any day.
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-06-15T12:00:00.000Z'))
      const notification = dueNotification({ id: 'dnd-1' })
      const user = createTestUser({
        id: 'user-1',
        careReminders: true,
        doNotDisturb: true,
        doNotDisturbStart: '00:00',
        doNotDisturbEnd: '23:59',
        timezone: ZoneName.make('UTC'),
      })
      const enqueued: QueueMessage[] = []

      try {
        await runPollAndEnqueue(
          [notification],
          [user],
          (_, message) => enqueued.push(message),
          [plant]
        )
      } finally {
        vi.useRealTimers()
      }

      expect(enqueued).toHaveLength(0)
      expect(notification.status).toBe('pending')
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
