import { careDayOf } from '@lily/api/__tests__/integration/care-rows'
import { MockAlerterLive } from '@lily/api/__tests__/mocks/alerter'
import { createMockMessageQueue } from '@lily/api/__tests__/mocks/message-queue'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { withSpanEvents } from '@lily/api/__tests__/mocks/span-events'
import { CareReadsLive } from '@lily/api/contexts/care'
import {
  ActivityPushTokenRepository,
  ActivityPushTokenRepositoryLive,
} from '@lily/api/repositories/activity-push-token.repository'
import { CanopyRepositoryLive } from '@lily/api/repositories/canopy.repository'
import { CareLogRepositoryLive } from '@lily/api/repositories/care-log.repository'
import { CareScheduleRepositoryLive } from '@lily/api/repositories/care-schedule.repository'
import { DelegationRepositoryLive } from '@lily/api/repositories/delegation.repository'
import { DeviceTokenRepositoryLive } from '@lily/api/repositories/device-token.repository'
import { NotificationRepositoryLive } from '@lily/api/repositories/notification.repository'
import { NotificationDeliveryLive } from '@lily/api/repositories/notification-delivery.repository'
import { PlantRepositoryLive } from '@lily/api/repositories/plant.repository'
import { UserRepositoryLive } from '@lily/api/repositories/user.repository'
import { endActivity } from '@lily/api/services/activity-push-tokens/endpoints/end-activity'
import { listDeviceActivities } from '@lily/api/services/activity-push-tokens/endpoints/list-device-activities'
import { registerActivityToken } from '@lily/api/services/activity-push-tokens/endpoints/register-activity-token'
import { registerStartToken } from '@lily/api/services/activity-push-tokens/endpoints/register-start-token'
import {
  expireStaleActivities,
  expireStaleStartTokens,
} from '@lily/api/services/activity-scheduler/scheduler'
import type { CurrentUser } from '@lily/api/services/auth/middleware.types'
import { startCards, syncCards } from '@lily/api/services/live-activity/cards'
import type { QueueMessage } from '@lily/api/services/message-queue/types'
import { pollAndEnqueue } from '@lily/api/services/notification-scheduler/scheduler'
import { processMessage } from '@lily/api/services/notification-scheduler/worker'
import { PushService } from '@lily/api/services/push/service'
import {
  type LiveActivityPushMessage,
  PushSendError,
  PushTokenInvalidatedError,
} from '@lily/api/services/push/types'
import { DrizzleLive, PgLive } from '@lily/db'
import * as schema from '@lily/db/schema'
import { ActivityStartMismatchError, Rating, ZoneName } from '@lily/shared'
import { failureOf } from '@lily/shared/testing'
import { and, eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import {
  Array as Arr,
  ConfigProvider,
  Effect,
  Exit,
  Layer,
  Option,
  References,
} from 'effect'
import pg from 'pg'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

const { Pool } = pg

const ROUNDS = 12
const MINUTE = 60_000
const CONCURRENT_PUSHES = 3

const RepositoriesLive = Layer.mergeAll(
  ActivityPushTokenRepositoryLive,
  CanopyRepositoryLive,
  CareLogRepositoryLive,
  CareScheduleRepositoryLive,
  CareReadsLive,
  DelegationRepositoryLive,
  DeviceTokenRepositoryLive,
  NotificationRepositoryLive,
  NotificationDeliveryLive,
  PlantRepositoryLive,
  UserRepositoryLive
).pipe(
  Layer.provideMerge(DrizzleLive),
  Layer.provideMerge(PgLive),
  Layer.provide(
    ConfigProvider.layer(
      ConfigProvider.fromUnknown({
        DATABASE_URL: process.env.DATABASE_URL_TEST,
      })
    )
  )
)

interface SendPause {
  readonly to: string
  readonly reached: () => void
  readonly released: Promise<void>
}

const pushServiceRecording = (
  sent: LiveActivityPushMessage[],
  failingTokens: ReadonlyArray<string>,
  pause?: SendPause
) =>
  Layer.succeed(PushService, {
    sendBatch: (messages) =>
      Effect.succeed(
        Arr.map(messages, () => ({
          id: `ticket-${crypto.randomUUID()}`,
          status: 'ok' as const,
        }))
      ),
    sendLiveActivity: (message) =>
      Effect.gen(function* () {
        sent.push(message)
        if (message._tag === 'LiveActivityStart' && message.to === pause?.to) {
          pause.reached()
          yield* Effect.promise(() => pause.released)
        }
        yield* Effect.sleep('5 millis')
        if (Arr.contains(failingTokens, message.to)) {
          return yield* new PushSendError({ message: 'APNs 500' })
        }
        return { id: `apns-${crypto.randomUUID()}`, status: 'ok' as const }
      }),
  })

describe.skipIf(!process.env.DATABASE_URL_TEST)(
  'Live Activity under concurrent care pushes - Integration',
  () => {
    let pool: pg.Pool
    let db: ReturnType<typeof drizzle<typeof schema>>
    let userId: string
    let plantId: string
    let devices: [string, string]

    beforeAll(async () => {
      pool = new Pool({ connectionString: process.env.DATABASE_URL_TEST })
      db = drizzle(pool, { schema })
      await db.execute(sql`TRUNCATE TABLE users RESTART IDENTITY CASCADE`)
      const stamp = Date.now()
      const [user] = await db
        .insert(schema.users)
        .values({
          email: `la-race-${stamp}@example.com`,
          name: `la-race-${stamp}`,
          emailVerified: true,
          timezone: ZoneName.make('UTC'),
        })
        .returning()
      if (!user) throw new Error('user insert returned nothing')
      userId = user.id
      const inserted = await db
        .insert(schema.deviceTokens)
        .values([
          {
            token: `ExponentPushToken[race-a-${stamp}]`,
            platform: 'ios',
            userId,
          },
          {
            token: `ExponentPushToken[race-b-${stamp}]`,
            platform: 'ios',
            userId,
          },
        ])
        .returning()
      const [a, b] = inserted
      if (!a || !b) throw new Error('device insert returned nothing')
      devices = [a.id, b.id]
      const [plant] = await db
        .insert(schema.plants)
        .values({
          userId,
          createdByUserId: userId,
          name: 'Monstera',
          health: 'HEALTHY',
          humidityRating: Rating.make(3),
          lightingRating: Rating.make(3),
          petToxicityRating: Rating.make(1),
          wateringRating: Rating.make(3),
        })
        .returning()
      if (!plant) throw new Error('plant insert returned nothing')
      plantId = plant.id
      await db.insert(schema.plantCareSchedules).values({
        plantId,
        careType: 'watering',
        frequencyDays: 7,
        nextCareAt: new Date(stamp - 86_400_000),
        dueDay: careDayOf(new Date(stamp - 86_400_000)),
      })
    })

    beforeEach(async () => {
      await db
        .delete(schema.notifications)
        .where(eq(schema.notifications.userId, userId))
      await db
        .delete(schema.activityPushTokens)
        .where(eq(schema.activityPushTokens.userId, userId))
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    afterAll(async () => {
      await db.execute(sql`TRUNCATE TABLE users RESTART IDENTITY CASCADE`)
      await pool.end()
    })

    const seedTokens = async (withCard: ReadonlyArray<0 | 1>) => {
      await db.insert(schema.activityPushTokens).values([
        ...Arr.map(devices, (deviceTokenId, i) => ({
          userId,
          deviceTokenId,
          kind: 'start' as const,
          token: `start-${i}`,
        })),
        ...Arr.map(withCard, (i) => ({
          userId,
          deviceTokenId: devices[i],
          kind: 'update' as const,
          activityId: `activity-${i}-${crypto.randomUUID()}`,
          token: `update-${i}`,
        })),
      ])
    }

    // One queue message per care batch: each poll picks up the row inserted
    // just before it, so the messages are distinct, as the overdue digest
    // and the regular reminder are in production.
    const enqueueCarePushes = async (count: number) => {
      const enqueued: QueueMessage[] = []
      const QueueLive = createMockMessageQueue({
        onEnqueue: (_topic, message) => {
          enqueued.push(message)
        },
      })
      for (let i = 0; i < count; i++) {
        await db.insert(schema.notifications).values({
          type: 'watering_reminder',
          scheduledAt: new Date(Date.now() - 60_000),
          userId,
          plantId,
        })
        await Effect.runPromise(
          pollAndEnqueue.pipe(
            Effect.provide(Layer.mergeAll(RepositoriesLive, QueueLive)),
            Effect.provideService(References.MinimumLogLevel, 'None')
          )
        )
      }
      expect(enqueued).toHaveLength(count)
      return enqueued
    }

    const runWorker = async (
      messages: ReadonlyArray<QueueMessage>,
      push: Layer.Layer<PushService>
    ) => {
      const exit = await Effect.runPromiseExit(
        Effect.all(
          Arr.map(messages, (message) =>
            processMessage(message, `claim-${message.id}`)
          ),
          {
            concurrency: 'unbounded',
            discard: true,
          }
        ).pipe(
          Effect.provide(
            Layer.mergeAll(RepositoriesLive, MockAlerterLive, push)
          ),
          Effect.provideService(References.MinimumLogLevel, 'None')
        )
      )
      expect(Exit.isSuccess(exit)).toBe(true)
    }

    const deliverConcurrently = async (
      messages: ReadonlyArray<QueueMessage>,
      failingTokens: ReadonlyArray<string> = []
    ) => {
      const sent: LiveActivityPushMessage[] = []
      await runWorker(messages, pushServiceRecording(sent, failingTokens))
      const statuses = await db
        .select({ status: schema.notifications.status })
        .from(schema.notifications)
        .where(eq(schema.notifications.userId, userId))
      expect(Arr.map(statuses, (s) => s.status)).toEqual(
        Arr.makeBy(messages.length, () => 'sent')
      )
      return sent
    }

    const count = (
      sent: ReadonlyArray<LiveActivityPushMessage>,
      tag: LiveActivityPushMessage['_tag'],
      to: string
    ) => Arr.filter(sent, (m) => m._tag === tag && m.to === to).length

    it('starts each card-less device once across concurrent care pushes', async () => {
      for (let round = 1; round <= ROUNDS; round++) {
        await db
          .delete(schema.activityPushTokens)
          .where(eq(schema.activityPushTokens.userId, userId))
        await db
          .delete(schema.notifications)
          .where(eq(schema.notifications.userId, userId))
        await seedTokens([])
        const sent = await deliverConcurrently(
          await enqueueCarePushes(CONCURRENT_PUSHES)
        )
        expect(count(sent, 'LiveActivityStart', 'start-0')).toBe(1)
        expect(count(sent, 'LiveActivityStart', 'start-1')).toBe(1)
      }
    }, 120_000)

    const deliverBatch = async () => {
      await db
        .delete(schema.notifications)
        .where(eq(schema.notifications.userId, userId))
      return deliverConcurrently(await enqueueCarePushes(1))
    }

    const asDevice = <A, E>(
      effect: Effect.Effect<
        A,
        E,
        Layer.Success<typeof RepositoriesLive> | CurrentUser
      >
    ) =>
      Effect.runPromise(
        effect.pipe(
          Effect.provide(
            Layer.mergeAll(
              RepositoriesLive,
              createMockCurrentUser({ id: userId })
            )
          )
        )
      )

    const startedOn = (
      batch: ReadonlyArray<LiveActivityPushMessage>,
      startToken: string
    ) =>
      Option.getOrThrow(
        Arr.findFirst(batch, (m) =>
          m._tag === 'LiveActivityStart' && m.to === startToken
            ? Option.some(m.attributes.activityId)
            : Option.none()
        )
      )

    // The app reports the activity id that came in the start's attributes as
    // both ids, as the tests below use one id per card.
    const confirm = (activityId: string, updateToken: string) =>
      asDevice(
        registerActivityToken({
          deviceTokenId: devices[0],
          activityId,
          updateToken,
          startId: activityId,
        })
      )

    const sweep = () =>
      Effect.runPromise(
        expireStaleActivities.pipe(
          Effect.provide(RepositoriesLive),
          Effect.provideService(References.MinimumLogLevel, 'None')
        )
      )

    const confirmThenEnd = async (
      batch: ReadonlyArray<LiveActivityPushMessage>
    ) => {
      const activityId = startedOn(batch, 'start-0')
      await confirm(activityId, 'update-0')
      vi.setSystemTime(Date.now() + MINUTE)
      await asDevice(endActivity(activityId))
    }

    // The eight tests below replay the runs of the same names in
    // packages/api/models/la-start.qnt.
    it('digestThenReminder: holds the reminder 2h18m after a digest the device never confirmed', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      await seedTokens([])
      const digest = await deliverBatch()
      vi.setSystemTime(Date.now() + 138 * MINUTE)
      const reminder = await deliverBatch()
      expect(
        count([...digest, ...reminder], 'LiveActivityStart', 'start-0'),
        'push-to-start sends to a device that confirmed none of them'
      ).toBe(1)
    })

    it('confirmedThenEnded: starts a fresh card once the confirmed one has ended', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      await seedTokens([])
      await confirmThenEnd(await deliverBatch())
      const reminder = await deliverBatch()
      expect(
        count(reminder, 'LiveActivityStart', 'start-0'),
        'fresh starts after the confirmed card ended'
      ).toBe(1)
      expect(
        count(reminder, 'LiveActivityStart', 'start-1'),
        'push-to-start sends to a device that confirmed none of them'
      ).toBe(0)
    })

    it('confirmedLongAgo: holds the reminder after an unconfirmed digest, however old the last confirmation', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      await seedTokens([])
      await confirmThenEnd(await deliverBatch())
      vi.setSystemTime(Date.now() + 601 * MINUTE)
      const digest = await deliverBatch()
      vi.setSystemTime(Date.now() + 120 * MINUTE)
      const reminder = await deliverBatch()
      expect(
        count([...digest, ...reminder], 'LiveActivityStart', 'start-0'),
        'push-to-start sends since the last confirmation, 10h back'
      ).toBe(1)
    })

    it('secondActivity: updates the second card of a device instead of starting a third', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      await seedTokens([])
      await confirmThenEnd(await deliverBatch())
      vi.setSystemTime(Date.now() + 781 * MINUTE)
      await confirm(startedOn(await deliverBatch(), 'start-0'), 'update-0b')
      await sweep()
      const reminder = await deliverBatch()
      expect(
        Arr.filter(reminder, (m) => m.to === 'update-0b' || m.to === 'start-0'),
        'pushes to the device whose second card was just confirmed'
      ).toMatchObject([{ _tag: 'LiveActivityUpdate', to: 'update-0b' }])
    })

    it('digestThenLateReminder: holds the reminder 10h1m after a digest the device never confirmed, while that card can still show', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      await seedTokens([])
      const digest = await deliverBatch()
      vi.setSystemTime(Date.now() + 601 * MINUTE)
      const reminder = await deliverBatch()
      vi.setSystemTime(Date.now() + 178 * MINUTE)
      const lastHeld = await deliverBatch()
      vi.setSystemTime(Date.now() + 2 * MINUTE)
      const nextStart = await deliverBatch()
      expect(
        count(
          [...digest, ...reminder, ...lastHeld],
          'LiveActivityStart',
          'start-0'
        ),
        'push-to-start sends within 13h of a start the device never confirmed'
      ).toBe(1)
      expect(
        count(nextStart, 'LiveActivityStart', 'start-0'),
        'push-to-start sends 13h01m after it'
      ).toBe(1)
    })

    it('lateReminderOnConfirmedCard: updates a confirmed card 10h1m after it started instead of starting one beside it', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      await seedTokens([])
      await confirm(startedOn(await deliverBatch(), 'start-0'), 'update-0')
      vi.setSystemTime(Date.now() + 601 * MINUTE)
      await sweep()
      const reminder = await deliverBatch()
      expect(
        Arr.filter(reminder, (m) => m.to === 'update-0' || m.to === 'start-0'),
        'pushes to the device whose card can still be on screen'
      ).toMatchObject([{ _tag: 'LiveActivityUpdate', to: 'update-0' }])
    })

    const setDue = (at: Date) =>
      db
        .update(schema.plantCareSchedules)
        .set({ nextCareAt: at, dueDay: careDayOf(at) })
        .where(eq(schema.plantCareSchedules.plantId, plantId))

    // Ends the user's cards as a reconcile sweep with nothing due does.
    const endCards = async (failingTokens: ReadonlyArray<string>) => {
      const ended: LiveActivityPushMessage[] = []
      await setDue(new Date(Date.now() + 7 * 86_400_000))
      try {
        await Effect.runPromise(
          syncCards(userId, 'keep').pipe(
            Effect.provide(
              Layer.mergeAll(
                RepositoriesLive,
                pushServiceRecording(ended, failingTokens)
              )
            ),
            Effect.provideService(References.MinimumLogLevel, 'None')
          )
        )
      } finally {
        await setDue(new Date(Date.now() - 86_400_000))
      }
      return ended
    }

    it('confirmMidBatch: holds a second batch when an old card posts again between the first batch’s claim and its send', async () => {
      await seedTokens([])
      const old = startedOn(await deliverBatch(), 'start-0')
      await confirm(old, 'update-0')
      await endCards([])
      await db
        .delete(schema.notifications)
        .where(eq(schema.notifications.userId, userId))
      const [digest, reminder] = await enqueueCarePushes(2)
      if (!digest || !reminder) throw new Error('two care pushes expected')

      let reached = () => {}
      const atSend = new Promise<void>((resolve) => {
        reached = resolve
      })
      let release = () => {}
      const released = new Promise<void>((resolve) => {
        release = resolve
      })
      const digestSent: LiveActivityPushMessage[] = []
      const digestRun = runWorker(
        [digest],
        pushServiceRecording(digestSent, [], {
          to: 'start-0',
          reached,
          released,
        })
      )
      await atSend
      await confirm(old, 'update-0')
      await endCards([])
      const reminderSent: LiveActivityPushMessage[] = []
      await runWorker([reminder], pushServiceRecording(reminderSent, []))
      release()
      await digestRun

      expect(
        count(digestSent, 'LiveActivityStart', 'start-0'),
        'push-to-start sends for the digest'
      ).toBe(1)
      expect(
        count(reminderSent, 'LiveActivityStart', 'start-0'),
        'push-to-start sends for the reminder while the digest card is unconfirmed'
      ).toBe(0)
    })

    it('lostEnd: updates the card a failed End push left on the device instead of starting another', async () => {
      await seedTokens([])
      await confirm(startedOn(await deliverBatch(), 'start-0'), 'update-0')
      expect(await endCards(['update-0'])).toMatchObject([
        { _tag: 'LiveActivityEnd', to: 'update-0' },
      ])

      const reminder = await deliverBatch()
      expect(
        Arr.filter(reminder, (m) => m.to === 'update-0' || m.to === 'start-0'),
        'pushes to the device that still shows its card'
      ).toMatchObject([{ _tag: 'LiveActivityUpdate', to: 'update-0' }])
    })

    const postThenEnd = async (
      startId: string
    ): Promise<ReadonlyArray<LiveActivityPushMessage>> => {
      vi.useFakeTimers({ toFake: ['Date'] })
      await seedTokens([])
      const activityId = startedOn(await deliverBatch(), 'start-0')
      await asDevice(
        registerActivityToken({
          deviceTokenId: devices[0],
          activityId,
          updateToken: 'update-0',
          startId,
        })
      )
      vi.setSystemTime(Date.now() + MINUTE)
      await asDevice(endActivity(activityId))
      vi.setSystemTime(Date.now() + 120 * MINUTE)
      return deliverBatch()
    }

    it('holds the reminder when the only post named another start', async () => {
      expect(
        count(
          await postThenEnd('another-start'),
          'LiveActivityStart',
          'start-0'
        ),
        'push-to-start sends to a device that never posted the card of its start'
      ).toBe(0)
    })

    it('still expires a card 13h after it started when it posted a rotated token since', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      await seedTokens([])
      const activityId = startedOn(await deliverBatch(), 'start-0')
      await confirm(activityId, 'update-0')
      vi.setSystemTime(Date.now() + 779 * MINUTE)
      await confirm(activityId, 'update-0-rotated')
      vi.setSystemTime(Date.now() + 2 * MINUTE)
      await sweep()
      const rows = await db
        .select({ status: schema.activityPushTokens.status })
        .from(schema.activityPushTokens)
        .where(eq(schema.activityPushTokens.token, 'update-0-rotated'))
      expect(rows).toEqual([{ status: 'expired' }])
    })

    it.each([
      {
        name: 'never confirmed for 14 days',
        startedDaysAgo: 15,
        confirmedDaysAgo: Option.none<number>(),
      },
      {
        name: 'last confirmed 31 days ago',
        startedDaysAgo: 60,
        confirmedDaysAgo: Option.some(31),
      },
    ])(
      'keeps a start token the app registers again after the sweep expired it: $name',
      async ({ startedDaysAgo, confirmedDaysAgo }) => {
        const daysAgo = (days: number) =>
          new Date(Date.now() - days * 86_400_000)
        await db.insert(schema.activityPushTokens).values({
          userId,
          deviceTokenId: devices[0],
          kind: 'start',
          token: 'start-0',
          status: 'expired',
          startedAt: daysAgo(startedDaysAgo),
          lastConfirmedAt: Option.getOrNull(
            Option.map(confirmedDaysAgo, daysAgo)
          ),
        })

        await asDevice(
          registerStartToken({
            deviceTokenId: devices[0],
            startToken: 'start-0',
          })
        )
        await Effect.runPromise(
          expireStaleStartTokens.pipe(
            Effect.provide(RepositoriesLive),
            Effect.provideService(References.MinimumLogLevel, 'None')
          )
        )

        const rows = await db
          .select({ status: schema.activityPushTokens.status })
          .from(schema.activityPushTokens)
          .where(eq(schema.activityPushTokens.token, 'start-0'))
        expect(rows).toEqual([{ status: 'active' }])
      }
    )

    it('keeps both expiry clocks of an active start token the app registers again', async () => {
      const startedAt = new Date(Date.now() - 5 * 86_400_000)
      const lastConfirmedAt = new Date(Date.now() - 3 * 86_400_000)
      await db.insert(schema.activityPushTokens).values({
        userId,
        deviceTokenId: devices[0],
        kind: 'start',
        token: 'start-0',
        startedAt,
        lastConfirmedAt,
      })

      await asDevice(
        registerStartToken({ deviceTokenId: devices[0], startToken: 'start-0' })
      )

      const rows = await db
        .select({
          startedAt: schema.activityPushTokens.startedAt,
          lastConfirmedAt: schema.activityPushTokens.lastConfirmedAt,
        })
        .from(schema.activityPushTokens)
        .where(eq(schema.activityPushTokens.token, 'start-0'))
      expect(rows).toEqual([{ startedAt, lastConfirmedAt }])
    })

    it('leaves an expired card expired when its end arrives after the sweep', async () => {
      await db.insert(schema.activityPushTokens).values({
        userId,
        deviceTokenId: devices[0],
        kind: 'update',
        activityId: 'activity-swept',
        token: 'update-swept',
        status: 'expired',
      })

      const ended = await Effect.runPromise(
        Effect.flatMap(ActivityPushTokenRepository, (repo) =>
          repo.markEnded('activity-swept')
        ).pipe(Effect.provide(RepositoriesLive))
      )

      expect(ended).toBeNull()
      const rows = await db
        .select({ status: schema.activityPushTokens.status })
        .from(schema.activityPushTokens)
        .where(eq(schema.activityPushTokens.token, 'update-swept'))
      expect(rows).toEqual([{ status: 'expired' }])
    })

    it('updates the running card on every push and starts the other device once', async () => {
      for (let round = 1; round <= ROUNDS; round++) {
        await db
          .delete(schema.activityPushTokens)
          .where(eq(schema.activityPushTokens.userId, userId))
        await db
          .delete(schema.notifications)
          .where(eq(schema.notifications.userId, userId))
        await seedTokens([0])
        const sent = await deliverConcurrently(
          await enqueueCarePushes(CONCURRENT_PUSHES)
        )
        expect(count(sent, 'LiveActivityUpdate', 'update-0')).toBe(
          CONCURRENT_PUSHES
        )
        expect(count(sent, 'LiveActivityStart', 'start-0')).toBe(0)
        expect(count(sent, 'LiveActivityStart', 'start-1')).toBe(1)
      }
    }, 120_000)

    it('updates both running cards on every push and starts none', async () => {
      for (let round = 1; round <= ROUNDS; round++) {
        await db
          .delete(schema.activityPushTokens)
          .where(eq(schema.activityPushTokens.userId, userId))
        await db
          .delete(schema.notifications)
          .where(eq(schema.notifications.userId, userId))
        await seedTokens([0, 1])
        const sent = await deliverConcurrently(
          await enqueueCarePushes(CONCURRENT_PUSHES)
        )
        expect(count(sent, 'LiveActivityUpdate', 'update-0')).toBe(
          CONCURRENT_PUSHES
        )
        expect(count(sent, 'LiveActivityUpdate', 'update-1')).toBe(
          CONCURRENT_PUSHES
        )
        expect(count(sent, 'LiveActivityStart', 'start-0')).toBe(0)
        expect(count(sent, 'LiveActivityStart', 'start-1')).toBe(0)
      }
    }, 120_000)

    it.each([
      'new_follower',
      'nudge_to_water',
      'delegation_request',
      'streak_at_risk',
    ] as const)('makes no Live Activity call for a %s push', async (type) => {
      await seedTokens([0])
      await db.insert(schema.notifications).values({
        type,
        title: 'Hello',
        body: 'World',
        scheduledAt: new Date(Date.now() - 60_000),
        userId,
      })
      const enqueued: QueueMessage[] = []
      await Effect.runPromise(
        pollAndEnqueue.pipe(
          Effect.provide(
            Layer.mergeAll(
              RepositoriesLive,
              createMockMessageQueue({
                onEnqueue: (_topic, message) => {
                  enqueued.push(message)
                },
              })
            )
          ),
          Effect.provideService(References.MinimumLogLevel, 'None')
        )
      )
      expect(enqueued).toHaveLength(1)
      const sent = await deliverConcurrently(enqueued)
      expect(sent).toEqual([])
    })

    it('refreshes only the caretaker’s cards for a delegated plant’s push', async () => {
      const day = 86_400_000
      const [caretaker] = await db
        .insert(schema.users)
        .values({
          email: `la-caretaker-${Date.now()}@example.com`,
          name: `la-caretaker-${Date.now()}`,
          emailVerified: true,
          timezone: ZoneName.make('UTC'),
        })
        .returning()
      if (!caretaker) throw new Error('caretaker insert returned nothing')
      const [caretakerDevice] = await db
        .insert(schema.deviceTokens)
        .values({
          token: `ExponentPushToken[caretaker-${Date.now()}]`,
          platform: 'ios',
          userId: caretaker.id,
        })
        .returning()
      if (!caretakerDevice) throw new Error('device insert returned nothing')
      const [delegation] = await db
        .insert(schema.careDelegations)
        .values({
          ownerId: userId,
          caretakerId: caretaker.id,
          status: 'active',
          startDate: new Date(Date.now() - day),
          endDate: new Date(Date.now() + 7 * day),
        })
        .returning()
      if (!delegation) throw new Error('delegation insert returned nothing')
      await db
        .insert(schema.delegationPlants)
        .values({ delegationId: delegation.id, plantId })
      await seedTokens([0, 1])
      await db.insert(schema.activityPushTokens).values([
        {
          userId: caretaker.id,
          deviceTokenId: caretakerDevice.id,
          kind: 'start',
          token: 'caretaker-start',
        },
        {
          userId: caretaker.id,
          deviceTokenId: caretakerDevice.id,
          kind: 'update',
          activityId: `caretaker-${crypto.randomUUID()}`,
          token: 'caretaker-update',
        },
      ])
      await db.insert(schema.notifications).values({
        type: 'watering_reminder',
        scheduledAt: new Date(Date.now() - 60_000),
        userId: caretaker.id,
        plantId,
      })
      const enqueued: QueueMessage[] = []
      await Effect.runPromise(
        pollAndEnqueue.pipe(
          Effect.provide(
            Layer.mergeAll(
              RepositoriesLive,
              createMockMessageQueue({
                onEnqueue: (_topic, message) => {
                  enqueued.push(message)
                },
              })
            )
          ),
          Effect.provideService(References.MinimumLogLevel, 'None')
        )
      )
      expect(Arr.map(enqueued, (m) => m.payload.userId)).toEqual([caretaker.id])
      const deliver = async () => {
        const sent: LiveActivityPushMessage[] = []
        await Effect.runPromise(
          processMessage(enqueued[0] as QueueMessage, 'claim-1').pipe(
            Effect.provide(
              Layer.mergeAll(
                RepositoriesLive,
                MockAlerterLive,
                pushServiceRecording(sent, [])
              )
            ),
            Effect.provideService(References.MinimumLogLevel, 'None')
          )
        )
        return Arr.map(sent, (m) => `${m._tag}:${m.to}`)
      }
      // A caretaker's backlog holds only their own plants, so with nothing of
      // theirs due the card ends. The owner's devices stay untouched.
      const delegatedOnly = await deliver()
      expect(delegatedOnly).toEqual(['LiveActivityEnd:caretaker-update'])

      const [ownPlant] = await db
        .insert(schema.plants)
        .values({
          userId: caretaker.id,
          createdByUserId: caretaker.id,
          name: 'Pothos',
          health: 'HEALTHY',
          humidityRating: Rating.make(3),
          lightingRating: Rating.make(3),
          petToxicityRating: Rating.make(1),
          wateringRating: Rating.make(3),
        })
        .returning()
      if (!ownPlant) throw new Error('plant insert returned nothing')
      const dueAt = new Date(Date.now() - day)
      await db.insert(schema.plantCareSchedules).values({
        plantId: ownPlant.id,
        careType: 'watering',
        frequencyDays: 7,
        nextCareAt: dueAt,
        dueDay: careDayOf(dueAt),
      })
      await db
        .update(schema.notifications)
        .set({ status: 'queued', pushStartedAt: null })
        .where(eq(schema.notifications.userId, caretaker.id))
      const withOwnPlant = await deliver()
      expect(withOwnPlant).toEqual(['LiveActivityStart:caretaker-start'])
      await db
        .delete(schema.careDelegations)
        .where(eq(schema.careDelegations.id, delegation.id))
    })

    it('still updates the second card and marks the push sent when the first card fails', async () => {
      await seedTokens([0, 1])
      const sent = await deliverConcurrently(await enqueueCarePushes(1), [
        'update-0',
      ])
      expect(count(sent, 'LiveActivityUpdate', 'update-1')).toBe(1)
      expect(count(sent, 'LiveActivityStart', 'start-0')).toBe(0)
      expect(count(sent, 'LiveActivityStart', 'start-1')).toBe(0)
    })

    const rejectingUpdateToken = (
      sent: LiveActivityPushMessage[],
      rejected: string
    ) =>
      Layer.succeed(PushService, {
        sendBatch: (messages) =>
          Effect.succeed(
            Arr.map(messages, () => ({
              id: `ticket-${crypto.randomUUID()}`,
              status: 'ok' as const,
            }))
          ),
        sendLiveActivity: (message) => {
          sent.push(message)
          return message.to === rejected
            ? Effect.fail(
                new PushTokenInvalidatedError({
                  message: 'gone',
                  reason: 'ExpiredToken',
                })
              )
            : Effect.succeed({
                id: `apns-${crypto.randomUUID()}`,
                status: 'ok' as const,
              })
        },
      })

    const postCard = (activityId: string) =>
      Effect.runPromise(
        withSpanEvents(
          registerActivityToken({
            deviceTokenId: devices[0],
            activityId,
            updateToken: 'update-0',
            startId: activityId,
          })
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              RepositoriesLive,
              createMockCurrentUser({ id: userId })
            )
          )
        )
      )

    // The card of device 0 is still on screen when a care batch finds APNs
    // calling its update token dead, and the app posts it again after.
    const rejectThenPost = async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      await seedTokens([0])
      const [card] = await db
        .select()
        .from(schema.activityPushTokens)
        .where(
          and(
            eq(schema.activityPushTokens.userId, userId),
            eq(schema.activityPushTokens.kind, 'update')
          )
        )
      if (!card?.activityId) throw new Error('seeded card has no activity')
      const rejectedAt = new Date(Date.now() + MINUTE)
      vi.setSystemTime(rejectedAt)
      const sent: LiveActivityPushMessage[] = []
      const [message] = await enqueueCarePushes(1)
      if (!message) throw new Error('no care push enqueued')
      const batch = await Effect.runPromise(
        withSpanEvents(processMessage(message, `claim-${message.id}`)).pipe(
          Effect.provide(
            Layer.mergeAll(
              RepositoriesLive,
              MockAlerterLive,
              rejectingUpdateToken(sent, 'update-0')
            )
          )
        )
      )
      vi.setSystemTime(Date.now() + 30 * MINUTE)
      const post = await postCard(card.activityId)
      return {
        activityId: card.activityId,
        startedAt: card.startedAt,
        rejectedAt,
        sent,
        batch,
        post,
      }
    }

    it('logs the activity of an update token APNs rejects, and a later post of that card', async () => {
      const { activityId, startedAt, rejectedAt, sent, batch, post } =
        await rejectThenPost()

      expect(batch.events).toContainEqual({
        name: '[live-activity] LA update token invalidated',
        attributes: expect.objectContaining({
          activityId,
          deviceTokenId: devices[0],
          reason: 'ExpiredToken',
        }),
      })
      expect(
        count(sent, 'LiveActivityStart', 'start-0'),
        'push-to-start sends beside the card the batch took for gone'
      ).toBe(1)
      expect(post.events).toContainEqual({
        name: '[live-activity] LA card outlived its token',
        attributes: expect.objectContaining({
          activityId,
          deviceTokenId: devices[0],
          startedAt: startedAt.toISOString(),
          endedAt: rejectedAt.toISOString(),
        }),
      })
      expect(post.spans).toContainEqual({
        name: 'ActivityPushTokensService.registerActivityToken',
        attributes: expect.objectContaining({ activityId }),
      })
      expect(post.value).toMatchObject({
        activityId,
        status: 'active',
      })
    })

    it('does not call a card outlived when the app ended it after it posted again', async () => {
      const { activityId } = await rejectThenPost()
      await asDevice(endActivity(activityId))
      const repost = await postCard(activityId)
      expect(
        Arr.map(repost.events, (e) => e.name),
        'log lines of a post that follows an end by the app'
      ).not.toContain('[live-activity] LA card outlived its token')
    })

    const updateRow = async () => {
      const [row] = await db
        .select()
        .from(schema.activityPushTokens)
        .where(
          and(
            eq(schema.activityPushTokens.userId, userId),
            eq(schema.activityPushTokens.kind, 'update')
          )
        )
      if (!row?.activityId) throw new Error('no card row with an activity')
      return { ...row, activityId: row.activityId }
    }

    // APNs holds the push to `held` while `meanwhile` runs, then calls that
    // token dead.
    const rejectDuringPush = async (
      held: string,
      push: (service: Layer.Layer<PushService>) => Promise<unknown>,
      meanwhile: () => Promise<unknown>
    ) => {
      let reached = () => {}
      const atSend = new Promise<void>((resolve) => {
        reached = resolve
      })
      let release = () => {}
      const released = new Promise<void>((resolve) => {
        release = resolve
      })
      const sent: LiveActivityPushMessage[] = []
      const run = push(
        Layer.succeed(PushService, {
          sendBatch: () => Effect.succeed([]),
          sendLiveActivity: (message) =>
            Effect.gen(function* () {
              sent.push(message)
              if (message.to !== held) {
                return {
                  id: `apns-${crypto.randomUUID()}`,
                  status: 'ok' as const,
                }
              }
              reached()
              yield* Effect.promise(() => released)
              return yield* new PushTokenInvalidatedError({
                message: 'gone',
                reason: 'ExpiredToken',
              })
            }),
        })
      )
      await atSend
      await meanwhile()
      release()
      await run
      return sent
    }

    // The card of device 0 posts a rotated token while a push to its old one
    // is on its way to APNs.
    const rotateDuringPush = async (
      push: (service: Layer.Layer<PushService>) => Promise<unknown>
    ) => {
      const { activityId } = await updateRow()
      const sent = await rejectDuringPush('update-0', push, () =>
        asDevice(
          registerActivityToken({
            deviceTokenId: devices[0],
            activityId,
            updateToken: 'update-0-rotated',
            startId: activityId,
          })
        )
      )
      return { activityId, sent }
    }

    const pushesToDevice0 = (sent: ReadonlyArray<LiveActivityPushMessage>) =>
      Arr.filter(sent, (m) => m.to === 'start-0' || m.to.startsWith('update-0'))

    // Replays the run of the same name in packages/api/models/la-start.qnt.
    it('rotatedToken: keeps the card that posted a rotated token while a batch pushed its old one', async () => {
      await seedTokens([])
      await confirm(startedOn(await deliverBatch(), 'start-0'), 'update-0')
      await db
        .delete(schema.notifications)
        .where(eq(schema.notifications.userId, userId))
      const [message] = await enqueueCarePushes(1)
      if (!message) throw new Error('no care push enqueued')
      const { activityId, sent } = await rotateDuringPush((service) =>
        runWorker([message], service)
      )

      expect(await updateRow()).toMatchObject({
        activityId,
        token: 'update-0-rotated',
        status: 'active',
        lastFailedAt: null,
      })
      expect(
        pushesToDevice0(sent),
        'pushes of the batch that held the old token'
      ).toMatchObject([{ _tag: 'LiveActivityUpdate', to: 'update-0' }])
      expect(
        pushesToDevice0(await deliverBatch()),
        'pushes of the next batch to the device that still shows its card'
      ).toMatchObject([{ _tag: 'LiveActivityUpdate', to: 'update-0-rotated' }])
    })

    it('keeps the card that posted a rotated token while an End push went to its old one', async () => {
      await seedTokens([0])
      await setDue(new Date(Date.now() + 7 * 86_400_000))
      const rotated = await rotateDuringPush((service) =>
        Effect.runPromise(
          syncCards(userId, 'keep').pipe(
            Effect.provide(Layer.mergeAll(RepositoriesLive, service)),
            Effect.provideService(References.MinimumLogLevel, 'None')
          )
        )
      ).finally(() => setDue(new Date(Date.now() - 86_400_000)))

      expect(rotated.sent).toMatchObject([
        { _tag: 'LiveActivityEnd', to: 'update-0' },
      ])
      expect(await updateRow()).toMatchObject({
        activityId: rotated.activityId,
        token: 'update-0-rotated',
        status: 'active',
        lastFailedAt: null,
      })
    })

    // Replays the run of the same name in packages/api/models/la-start.qnt.
    it('newerActivity: starts no card beside one the device confirmed while a batch pushed the card before it', async () => {
      await seedTokens([])
      await confirm(startedOn(await deliverBatch(), 'start-0'), 'update-0')
      await db
        .delete(schema.notifications)
        .where(eq(schema.notifications.userId, userId))
      const [reminder, digest] = await enqueueCarePushes(2)
      if (!reminder || !digest) throw new Error('two care pushes expected')
      const digestSent: LiveActivityPushMessage[] = []
      const reminderSent = await rejectDuringPush(
        'update-0',
        (service) => runWorker([reminder], service),
        async () => {
          await runWorker(
            [digest],
            rejectingUpdateToken(digestSent, 'update-0')
          )
          await confirm(startedOn(digestSent, 'start-0'), 'update-0-newer')
        }
      )

      expect(
        pushesToDevice0(reminderSent),
        'pushes of the batch that read the card before the one on screen'
      ).toMatchObject([{ _tag: 'LiveActivityUpdate', to: 'update-0' }])
      expect(await updateRow()).toMatchObject({
        activityId: startedOn(digestSent, 'start-0'),
        token: 'update-0-newer',
        status: 'active',
        lastFailedAt: null,
      })
    })

    // Replays the run of the same name in packages/api/models/la-start.qnt.
    it('rotatedStartToken: keeps the start token the app registered while a start went to the one before it', async () => {
      await seedTokens([])
      const [message] = await enqueueCarePushes(1)
      if (!message) throw new Error('no care push enqueued')
      await rejectDuringPush(
        'start-0',
        (service) => runWorker([message], service),
        () =>
          asDevice(
            registerStartToken({
              deviceTokenId: devices[0],
              startToken: 'start-0-rotated',
            })
          )
      )

      expect(
        await db
          .select({
            token: schema.activityPushTokens.token,
            status: schema.activityPushTokens.status,
          })
          .from(schema.activityPushTokens)
          .where(
            and(
              eq(schema.activityPushTokens.deviceTokenId, devices[0]),
              eq(schema.activityPushTokens.kind, 'start')
            )
          )
      ).toEqual([{ token: 'start-0-rotated', status: 'active' }])
    })

    const registerStart0 = (startToken: string) =>
      asDevice(registerStartToken({ deviceTokenId: devices[0], startToken }))

    const rejectStart0 = async (meanwhile: () => Promise<unknown>) => {
      const [message] = await enqueueCarePushes(1)
      if (!message) throw new Error('no care push enqueued')
      return rejectDuringPush(
        'start-0',
        (service) => runWorker([message], service),
        meanwhile
      )
    }

    // The two tests below replay the runs of the same names in
    // packages/api/models/la-start.qnt.
    it('rejectedStart: starts a card 15 min after APNs rejected a start, once the app registered a start token', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      await seedTokens([])
      const rejected = await rejectStart0(() => Promise.resolve())
      await registerStart0('start-0-next')
      vi.setSystemTime(Date.now() + 15 * MINUTE)
      const next = await deliverBatch()

      expect(
        count(next, 'LiveActivityStart', 'start-0-next'),
        'push-to-start sends to the device whose start APNs rejected'
      ).toBe(1)
      expect(
        count([...rejected, ...next], 'LiveActivityStart', 'start-1'),
        'push-to-start sends to the device whose start APNs accepted'
      ).toBe(1)
    })

    it('rejectedRotatedStart: starts a card 15 min after APNs rejected a start to the token before the one the app registered', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      await seedTokens([])
      await rejectStart0(() => registerStart0('start-0-rotated'))
      vi.setSystemTime(Date.now() + 15 * MINUTE)

      expect(
        count(await deliverBatch(), 'LiveActivityStart', 'start-0-rotated')
      ).toBe(1)
    })

    it('holds the device of an unconfirmed start after APNs rejected a forced start', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      await seedTokens([])
      const accepted = await deliverBatch()
      vi.setSystemTime(Date.now() + MINUTE)
      await rejectDuringPush(
        'start-0',
        (service) =>
          Effect.runPromise(
            startCards(userId, {
              alert: (state) => ({ title: state.title, body: state.headline }),
              bypassCooldown: true,
            }).pipe(
              Effect.provide(Layer.mergeAll(RepositoriesLive, service)),
              Effect.provideService(References.MinimumLogLevel, 'None')
            )
          ),
        () => Promise.resolve()
      )
      await registerStart0('start-0-next')
      vi.setSystemTime(Date.now() + 15 * MINUTE)
      const next = await deliverBatch()

      expect(count(accepted, 'LiveActivityStart', 'start-0')).toBe(1)
      expect(count(next, 'LiveActivityStart', 'start-0-next')).toBe(0)
    })

    const replayAppReconcileOnDevice0 = async (
      meanwhile: () => Promise<ReadonlyArray<string>>
    ) => {
      const { activityIds } = await asDevice(
        listDeviceActivities({ deviceTokenId: devices[0] })
      )
      const shown = await meanwhile()
      const reported: Array<{ activityId: string; ended: boolean }> = []
      for (const activityId of activityIds) {
        if (Arr.contains(shown, activityId)) continue
        const exit = await Effect.runPromiseExit(
          endActivity(activityId).pipe(
            Effect.provide(
              Layer.mergeAll(
                RepositoriesLive,
                createMockCurrentUser({ id: userId })
              )
            )
          )
        )
        reported.push({ activityId, ended: Exit.isSuccess(exit) })
      }
      return reported
    }

    it('swipedCard: starts a card once the app reported the one the user swiped away', async () => {
      await seedTokens([])
      const swiped = startedOn(await deliverBatch(), 'start-0')
      await confirm(swiped, 'update-0')

      expect(
        pushesToDevice0(await deliverBatch()),
        'pushes of the batch that still holds the card the user swiped away'
      ).toMatchObject([{ _tag: 'LiveActivityUpdate', to: 'update-0' }])

      expect(
        await replayAppReconcileOnDevice0(() => Promise.resolve([])),
        'cards the app reported once the device showed none'
      ).toEqual([{ activityId: swiped, ended: true }])
      expect(
        pushesToDevice0(await deliverBatch()),
        'pushes of the batch after the app reported the swiped card'
      ).toMatchObject([{ _tag: 'LiveActivityStart', to: 'start-0' }])
    })

    it('startedMidReconcile: keeps the card that started and posted while the app reported the one before it', async () => {
      await seedTokens([])
      const swiped = startedOn(await deliverBatch(), 'start-0')
      await confirm(swiped, 'update-0')
      await db
        .delete(schema.notifications)
        .where(eq(schema.notifications.userId, userId))
      const [reminder] = await enqueueCarePushes(1)
      if (!reminder) throw new Error('no care push enqueued')
      const reminderSent: LiveActivityPushMessage[] = []

      const reported = await replayAppReconcileOnDevice0(async () => {
        await runWorker(
          [reminder],
          rejectingUpdateToken(reminderSent, 'update-0')
        )
        const next = startedOn(reminderSent, 'start-0')
        await confirm(next, 'update-0-next')
        return [next]
      })

      expect(
        reported,
        'cards the app reported while the device showed the next one'
      ).toEqual([{ activityId: swiped, ended: false }])
      expect(await updateRow()).toMatchObject({
        activityId: startedOn(reminderSent, 'start-0'),
        token: 'update-0-next',
        status: 'active',
      })
      expect(
        pushesToDevice0(await deliverBatch()),
        'pushes of the batch after the reconcile'
      ).toMatchObject([{ _tag: 'LiveActivityUpdate', to: 'update-0-next' }])
    })

    // Replays the run of the same name in packages/api/models/la-start.qnt.
    it('postsAcrossTwoStarts: refuses the post of the first card once the device confirmed the card of the second start', async () => {
      await seedTokens([])
      const first = startedOn(await deliverBatch(), 'start-0')
      await confirm(first, 'update-0')
      expect(await endCards([])).toMatchObject([
        { _tag: 'LiveActivityEnd', to: 'update-0' },
      ])
      const second = startedOn(await deliverBatch(), 'start-0')

      await confirm(first, 'update-0')
      expect(
        await updateRow(),
        'card row after the first card posted while the second start was unconfirmed'
      ).toMatchObject({ activityId: first, status: 'active' })

      await confirm(second, 'update-0-second')
      const late = await Effect.runPromiseExit(
        registerActivityToken({
          deviceTokenId: devices[0],
          activityId: first,
          updateToken: 'update-0',
          startId: first,
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              RepositoriesLive,
              createMockCurrentUser({ id: userId })
            )
          )
        )
      )

      expect(failureOf(late)).toBeInstanceOf(ActivityStartMismatchError)
      expect(
        await updateRow(),
        'card row after the first card posted once the second start was confirmed'
      ).toMatchObject({
        activityId: second,
        token: 'update-0-second',
        status: 'active',
      })
      expect(
        pushesToDevice0(await deliverBatch()),
        'pushes of the next batch to the card of the second start'
      ).toMatchObject([{ _tag: 'LiveActivityUpdate', to: 'update-0-second' }])
    })
  }
)
