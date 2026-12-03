import { casesAwaitedToTheirEnd } from '@lily/api/__tests__/integration/awaited-cases'
import { settled } from '@lily/api/__tests__/integration/canopy-layers'
import { removeAsCurrentUser } from '@lily/api/__tests__/integration/care-layers'
import {
  deadlocks,
  sessionsWaitingForALock,
} from '@lily/api/__tests__/integration/lock-waits'
import { NoStoredPhotosLive } from '@lily/api/__tests__/mocks/account-photo.repository'
import { MockAlerterLive } from '@lily/api/__tests__/mocks/alerter'
import { createMockEventBus } from '@lily/api/__tests__/mocks/event-bus'
import { createInMemoryGCS } from '@lily/api/__tests__/mocks/gcs.service'
import { createMockLimitChecker } from '@lily/api/__tests__/mocks/limit-checker'
import { createMockMessageQueue } from '@lily/api/__tests__/mocks/message-queue'
import { createFailingPushService } from '@lily/api/__tests__/mocks/push.service'
import { createInMemoryRedisQueue } from '@lily/api/__tests__/mocks/redis-queue'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { createMockWeatherRepository } from '@lily/api/__tests__/mocks/weather.repository'
import { createMockWeatherCache } from '@lily/api/__tests__/mocks/weather-cache'
import { createMockWeatherProvider } from '@lily/api/__tests__/mocks/weather-provider'
import { CareReadsLive } from '@lily/api/contexts/care'
import { ReminderStoreLive } from '@lily/api/contexts/reminders'
import { type Transaction, transactQuietly } from '@lily/api/kernel/transact'
import { ActivityPushTokenRepositoryLive } from '@lily/api/repositories/activity-push-token.repository'
import { CanopyRepositoryLive } from '@lily/api/repositories/canopy.repository'
import { CareLogRepositoryLive } from '@lily/api/repositories/care-log.repository'
import { CarePlanRepositoryLive } from '@lily/api/repositories/care-plan.repository'
import { CareScheduleRepositoryLive } from '@lily/api/repositories/care-schedule.repository'
import {
  DeadLetterRepository,
  DeadLetterRepositoryLive,
} from '@lily/api/repositories/dead-letter.repository'
import { DelegationRepositoryLive } from '@lily/api/repositories/delegation.repository'
import { DeviceTokenRepositoryLive } from '@lily/api/repositories/device-token.repository'
import { NotificationRepositoryLive } from '@lily/api/repositories/notification.repository'
import {
  NotificationDelivery,
  NotificationDeliveryLive,
} from '@lily/api/repositories/notification-delivery.repository'
import { PlantRepositoryLive } from '@lily/api/repositories/plant.repository'
import { RefreshTokenRepositoryLive } from '@lily/api/repositories/refresh-token.repository'
import { RoomRepositoryLive } from '@lily/api/repositories/room.repository'
import { StoredRefRepositoryLive } from '@lily/api/repositories/stored-ref.repository'
import { SubscriptionRepositoryLive } from '@lily/api/repositories/subscription.repository'
import { UserRepositoryLive } from '@lily/api/repositories/user.repository'
import { MessageQueue } from '@lily/api/services/message-queue/service'
import { consumeNext } from '@lily/api/services/notification-scheduler/worker'
import { purgeAccount } from '@lily/api/services/user/helpers/purge-account'
import { DrizzleLive, PgLive } from '@lily/db'
import * as schema from '@lily/db/schema'
import { Rating } from '@lily/shared'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import {
  Array,
  Effect,
  Exit,
  Layer,
  ManagedRuntime,
  Option,
  References,
} from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import type { SqlError } from 'effect/sql/SqlError'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect } from 'vitest'

const BaseLive = Layer.mergeAll(
  ActivityPushTokenRepositoryLive,
  CanopyRepositoryLive,
  CareLogRepositoryLive,
  CarePlanRepositoryLive,
  CareScheduleRepositoryLive,
  CareReadsLive,
  DeadLetterRepositoryLive,
  DelegationRepositoryLive,
  DeviceTokenRepositoryLive,
  NotificationRepositoryLive,
  NotificationDeliveryLive,
  ReminderStoreLive,
  PlantRepositoryLive,
  RefreshTokenRepositoryLive,
  RoomRepositoryLive,
  StoredRefRepositoryLive,
  SubscriptionRepositoryLive,
  UserRepositoryLive
).pipe(Layer.provideMerge(DrizzleLive), Layer.provideMerge(PgLive))

type Base = Layer.Success<typeof BaseLive>

// The advisory keyspace the pause trigger waits in. No kernel lock uses it.
const PAUSE_KEYSPACE = 457_457

const MINUTE = 60_000

const THIS_DEQUEUE = {
  deliveryMessageId: 'this-message',
  deliveryClaim: 'this-dequeue',
}

describe.skipIf(!process.env.DATABASE_URL_TEST)(
  'A delete of what a dead letter names against the worker writing it - Integration',
  () => {
    const it = casesAwaitedToTheirEnd()
    let pool: pg.Pool
    let db: ReturnType<typeof drizzle<typeof schema>>
    let runtime: ManagedRuntime.ManagedRuntime<
      Base,
      Layer.Error<typeof BaseLive>
    >

    const mocks = () =>
      Layer.mergeAll(
        createMockEventBus(),
        createInMemoryGCS().layer,
        NoStoredPhotosLive,
        createMockLimitChecker(),
        createMockMessageQueue(),
        createFailingPushService(),
        MockAlerterLive,
        createMockWeatherProvider(),
        createMockWeatherCache(),
        createMockWeatherRepository()
      )

    const endingOf = async <A, E>(
      effect: Effect.Effect<
        A,
        E,
        Base | Layer.Success<ReturnType<typeof mocks>>
      >
    ) => {
      const exit = await runtime.runPromiseExit(
        effect.pipe(
          Effect.provide(mocks()),
          Effect.provideService(References.MinimumLogLevel, 'None')
        )
      )
      return exit._tag
    }

    const aUserWithADevice = async () => {
      const [user] = await db
        .insert(schema.users)
        .values({
          email: `purge-dlq-${crypto.randomUUID()}@example.com`,
          name: `purge_dlq_${crypto.randomUUID()}`,
          emailVerified: true,
          doNotDisturb: false,
        })
        .returning()
      if (!user) throw new Error('user insert returned nothing')
      await db.insert(schema.deviceTokens).values({
        token: `ExponentPushToken[${crypto.randomUUID()}]`,
        platform: 'ios',
        userId: user.id,
      })
      return user.id
    }

    const aPlantOf = async (userId: string) => {
      const [plant] = await db
        .insert(schema.plants)
        .values({
          userId,
          createdByUserId: userId,
          name: 'Fern',
          health: 'HEALTHY',
          humidityRating: Rating.make(3),
          lightingRating: Rating.make(3),
          petToxicityRating: Rating.make(1),
          wateringRating: Rating.make(3),
        })
        .returning({ id: schema.plants.id })
      if (!plant) throw new Error('plant insert returned nothing')
      return plant.id
    }

    const aQueuedPush = async (
      userId: string,
      delivery: Partial<typeof schema.notifications.$inferInsert>
    ) => {
      const [row] = await db
        .insert(schema.notifications)
        .values({
          type: 'daily_tip',
          title: 'Tip',
          body: 'Rotate your plants',
          userId,
          scheduledAt: new Date(Date.now() - 5 * MINUTE),
          status: 'queued',
          queuedAt: new Date(Date.now() - 2 * MINUTE),
          ...delivery,
        })
        .returning({ id: schema.notifications.id })
      if (!row) throw new Error('notification insert returned nothing')
      return row.id
    }

    const anIdStarting = (start: string) =>
      `${start}${crypto.randomUUID().slice(start.length)}`

    const consumedAll = async (
      messageId: string,
      userId: string,
      notificationIds: ReadonlyArray<string>,
      plantIds: ReadonlyArray<string> = []
    ) => {
      const { queue, acked } = createInMemoryRedisQueue([
        JSON.stringify({
          id: messageId,
          topic: 'daily_tip',
          payload: { userId, notificationIds, plantIds },
          retryCount: 0,
          createdAt: new Date().toISOString(),
          scheduledAt: new Date().toISOString(),
        }),
      ])
      const ending = await endingOf(
        consumeNext.pipe(Effect.provideService(MessageQueue, queue))
      )
      return { ending, acked: acked.length }
    }

    const consumed = (
      messageId: string,
      userId: string,
      id: string,
      plantIds: ReadonlyArray<string> = []
    ) => consumedAll(messageId, userId, [id], plantIds)

    const consume = async (...message: Parameters<typeof consumed>) =>
      (await consumed(...message)).ending

    /**
     * Starts `first`, which stops on a lock the test holds, then `second`, and
     * calls `release` once `second` waits or has ended.
     */
    const inTurn = async <First, Second>(
      first: () => Promise<First>,
      second: () => Promise<Second>,
      release: () => Promise<unknown>
    ) => {
      const leading = first()
      const paused = await sessionsWaitingForALock(pool, 1)
      const ended = new AbortController()
      const following = second().finally(() => ended.abort())
      await sessionsWaitingForALock(pool, 2, ended.signal)
      await release()
      return { paused, first: await leading, second: await following }
    }

    /**
     * Starts `first`, which stops at the row trigger `pauseAt`, then `second`,
     * and lets `first` go once `second` waits or has ended.
     */
    const raced = async <First, Second>(
      pauseAt: string,
      first: () => Promise<First>,
      second: () => Promise<Second>
    ) => {
      const pause = `pause_dlq_${crypto.randomUUID().replaceAll('-', '')}`
      const before = await deadlocks(pool)
      const gate = await pool.connect()
      try {
        await gate.query('SELECT pg_advisory_lock($1, 0)', [PAUSE_KEYSPACE])
        await pool.query(
          `CREATE FUNCTION ${pause}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock(${PAUSE_KEYSPACE}, 0); RETURN COALESCE(NEW, OLD); END $$`
        )
        await pool.query(
          `CREATE TRIGGER ${pause} ${pauseAt} EXECUTE FUNCTION ${pause}()`
        )

        const seen = await inTurn(first, second, () =>
          gate.query('SELECT pg_advisory_unlock_all()')
        )
        return { ...seen, deadlocks: (await deadlocks(pool)) - before }
      } finally {
        await gate.query('SELECT pg_advisory_unlock_all()')
        gate.release()
        await pool.query(`DROP FUNCTION IF EXISTS ${pause}() CASCADE`)
      }
    }

    /**
     * Starts `first`, which stops when it asks for the notification `heldId`,
     * then `second`, and lets the row go once `second` waits or has ended.
     */
    const racedBehindARow = async <First, Second>(
      heldId: string,
      first: () => Promise<First>,
      second: () => Promise<Second>
    ) => {
      const before = await deadlocks(pool)
      const holder = await pool.connect()
      try {
        await holder.query('BEGIN')
        await holder.query(
          'SELECT 1 FROM notifications WHERE id = $1 FOR UPDATE',
          [heldId]
        )
        const seen = await inTurn(first, second, () => holder.query('COMMIT'))
        return { ...seen, deadlocks: (await deadlocks(pool)) - before }
      } finally {
        await holder.query('ROLLBACK').finally(() => holder.release())
      }
    }

    /**
     * Pauses the worker at its dead-letter insert, which comes after it locked
     * the notification row, and deletes meanwhile.
     */
    const deleteWhileTheWorkerIsPaused = async <Worker>(
      userId: string,
      worker: () => Promise<Worker>,
      rival: () => Promise<string>
    ) => {
      const { first, second, ...seen } = await raced(
        `BEFORE INSERT ON dead_letter_messages FOR EACH ROW WHEN (NEW.user_id = '${userId}')`,
        worker,
        rival
      )
      return { ...seen, worker: first, delete: second }
    }

    const purge = (userId: string) => () =>
      endingOf(settled(purgeAccount(userId)))

    const remove = (userId: string, plantId: string) => () =>
      endingOf(
        settled(removeAsCurrentUser(plantId)).pipe(
          Effect.provide(createMockCurrentUser({ id: userId }))
        )
      )

    const plantsLeft = async (plantId: string) => {
      const { rows } = await db.execute(
        sql`SELECT 1 FROM plants WHERE id = ${plantId}::uuid`
      )
      return rows.length
    }

    const recordedFor = async (messageId: string, id: string) => {
      const [row] = await db
        .select({ status: schema.notifications.status })
        .from(schema.notifications)
        .where(eq(schema.notifications.id, id))
      const deadLetters = await db
        .select({ plantId: schema.deadLetterMessages.plantId })
        .from(schema.deadLetterMessages)
        .where(eq(schema.deadLetterMessages.originalMessageId, messageId))
      return { status: row?.status, deadLetters }
    }

    const aPlantRemovedBeforeItsMessageArrives = async (userId: string) => {
      const plantId = await aPlantOf(userId)
      await db.delete(schema.plants).where(eq(schema.plants.id, plantId))
      return plantId
    }

    const leftOf = async (userId: string) => {
      const accounts = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.id, userId))
      const { rows } = await db.execute(sql`
        SELECT 1 FROM dead_letter_messages
        WHERE user_id = ${userId}::uuid OR strpos(payload::text, ${userId}) > 0
      `)
      return { accounts: accounts.length, deadLetters: rows.length }
    }

    beforeAll(() => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL_TEST })
      db = drizzle(pool, { schema })
      runtime = ManagedRuntime.make(BaseLive)
    })

    beforeEach(async () => {
      await db.execute(
        sql`TRUNCATE TABLE users, canopies, outbox, dead_letter_messages RESTART IDENTITY CASCADE`
      )
    })

    afterAll(async () => {
      await runtime.dispose()
      await pool.end()
    })

    it('purges the account while the worker is between failing a push for the last time and writing its dead letter', async () => {
      const userId = await aUserWithADevice()
      const id = await aQueuedPush(userId, { retryCount: 2 })

      const outcome = await deleteWhileTheWorkerIsPaused(
        userId,
        () => consume(`exhausted-${id}`, userId, id),
        purge(userId)
      )

      expect(outcome).toEqual({
        paused: 1,
        worker: 'Success',
        delete: 'Success',
        deadlocks: 0,
      })
      expect(await leftOf(userId)).toEqual({ accounts: 0, deadLetters: 0 })
    })

    it('purges the account while the worker is between failing an unconfirmed earlier push and writing its dead letter', async () => {
      const userId = await aUserWithADevice()
      const messageId = `redelivered-${crypto.randomUUID()}`
      const id = await aQueuedPush(userId, {
        deliveryMessageId: messageId,
        deliveryClaim: 'the-dequeue-before',
        pushStartedAt: new Date(Date.now() - MINUTE),
      })

      const outcome = await deleteWhileTheWorkerIsPaused(
        userId,
        () => consume(messageId, userId, id),
        purge(userId)
      )

      expect(outcome).toEqual({
        paused: 1,
        worker: 'Success',
        delete: 'Success',
        deadlocks: 0,
      })
      expect(await leftOf(userId)).toEqual({ accounts: 0, deadLetters: 0 })
    })

    it('removes the plant while the worker is between failing its push for the last time and writing its dead letter', async () => {
      const userId = await aUserWithADevice()
      const plantId = await aPlantOf(userId)
      const id = await aQueuedPush(userId, {
        type: 'plant_anniversary',
        plantId,
        retryCount: 2,
      })

      const outcome = await deleteWhileTheWorkerIsPaused(
        userId,
        () => consume(`exhausted-${id}`, userId, id, [plantId]),
        remove(userId, plantId)
      )

      expect(outcome).toEqual({
        paused: 1,
        worker: 'Success',
        delete: 'Success',
        deadlocks: 0,
      })
      expect(await plantsLeft(plantId)).toBe(0)
    })

    it('removes the plant while the worker is between failing its unconfirmed earlier push and writing its dead letter', async () => {
      const userId = await aUserWithADevice()
      const plantId = await aPlantOf(userId)
      const messageId = `redelivered-${crypto.randomUUID()}`
      const id = await aQueuedPush(userId, {
        type: 'plant_anniversary',
        plantId,
        deliveryMessageId: messageId,
        deliveryClaim: 'the-dequeue-before',
        pushStartedAt: new Date(Date.now() - MINUTE),
      })

      const outcome = await deleteWhileTheWorkerIsPaused(
        userId,
        () => consume(messageId, userId, id, [plantId]),
        remove(userId, plantId)
      )

      expect(outcome).toEqual({
        paused: 1,
        worker: 'Success',
        delete: 'Success',
        deadlocks: 0,
      })
      expect(await plantsLeft(plantId)).toBe(0)
    })

    it('purges the account while the worker settles an unconfirmed push of a plant the purge has not reached yet', async () => {
      const userId = await aUserWithADevice()
      const plantId = await aPlantOf(userId)
      const messageId = `redelivered-${crypto.randomUUID()}`
      const id = await aQueuedPush(userId, {
        type: 'plant_anniversary',
        plantId,
        deliveryMessageId: messageId,
        deliveryClaim: 'the-dequeue-before',
        pushStartedAt: new Date(Date.now() - MINUTE),
      })

      // The purge deletes the account, then this row, then the plant, so it
      // stops holding the account and not yet the plant.
      const outcome = await raced(
        `BEFORE DELETE ON notifications FOR EACH ROW WHEN (OLD.id = '${id}')`,
        purge(userId),
        () => consume(messageId, userId, id, [plantId])
      )

      expect(outcome).toEqual({
        paused: 1,
        first: 'Success',
        second: 'Success',
        deadlocks: 0,
      })
      expect(await leftOf(userId)).toEqual({ accounts: 0, deadLetters: 0 })
    })

    it('purges the account while the worker claims the two rows of a message, of which the purge has deleted one', async () => {
      const userId = await aUserWithADevice()
      // The cascade of the purge deletes in the order the rows were written,
      // and the claim locks in id order.
      const deletedFirst = await aQueuedPush(userId, { id: anIdStarting('f') })
      const claimedFirst = await aQueuedPush(userId, { id: anIdStarting('0') })

      const outcome = await raced(
        `BEFORE DELETE ON notifications FOR EACH ROW WHEN (OLD.id = '${deletedFirst}')`,
        purge(userId),
        () =>
          consumedAll(`claimed-${crypto.randomUUID()}`, userId, [
            claimedFirst,
            deletedFirst,
          ])
      )

      expect(outcome).toEqual({
        paused: 1,
        first: 'Success',
        second: { ending: 'Success', acked: 1 },
        deadlocks: 0,
      })
      expect(await leftOf(userId)).toEqual({ accounts: 0, deadLetters: 0 })
    })

    it('purges the account while a claim holds the first row of a message and waits for the next', async () => {
      const userId = await aUserWithADevice()
      // The purge deletes the last row, then waits for the first. The claim
      // holds the first, then waits for the last.
      const last = await aQueuedPush(userId, { id: anIdStarting('f') })
      const first = await aQueuedPush(userId, { id: anIdStarting('0') })
      const next = await aQueuedPush(userId, { id: anIdStarting('8') })

      const outcome = await racedBehindARow(
        next,
        () =>
          endingOf(
            transactQuietly(
              Effect.flatMap(NotificationDelivery, (delivery) =>
                delivery.claimForDelivery([first, next, last], {
                  messageId: `claimed-${crypto.randomUUID()}`,
                  claim: 'this-dequeue',
                })
              )
            )
          ),
        purge(userId)
      )

      expect(outcome).toEqual({
        paused: 1,
        first: 'Success',
        second: 'Success',
        deadlocks: 0,
      })
      expect(await leftOf(userId)).toEqual({ accounts: 0, deadLetters: 0 })
    })

    const startPush = (ids: ReadonlyArray<string>) => () =>
      endingOf(
        transactQuietly(
          Effect.flatMap(NotificationDelivery, (delivery) =>
            delivery.startPush(ids, THIS_DEQUEUE.deliveryClaim)
          )
        )
      )

    it('purges the account while the start of a push holds the first row of a message and waits for the next', async () => {
      const userId = await aUserWithADevice()
      // The purge deletes the last row, then waits for the first. The start
      // of the push holds the first, then waits for the last.
      const last = await aQueuedPush(userId, {
        id: anIdStarting('f'),
        ...THIS_DEQUEUE,
      })
      const first = await aQueuedPush(userId, {
        id: anIdStarting('0'),
        ...THIS_DEQUEUE,
      })
      const next = await aQueuedPush(userId, {
        id: anIdStarting('8'),
        ...THIS_DEQUEUE,
      })

      const outcome = await racedBehindARow(
        next,
        startPush([first, next, last]),
        purge(userId)
      )

      expect(outcome).toEqual({
        paused: 1,
        first: 'Success',
        second: 'Success',
        deadlocks: 0,
      })
      expect(await leftOf(userId)).toEqual({ accounts: 0, deadLetters: 0 })
    })

    it('purges the account while a push starts on the two rows of a message, of which the purge has deleted one', async () => {
      const userId = await aUserWithADevice()
      const deletedFirst = await aQueuedPush(userId, {
        id: anIdStarting('f'),
        ...THIS_DEQUEUE,
      })
      const startedFirst = await aQueuedPush(userId, {
        id: anIdStarting('0'),
        ...THIS_DEQUEUE,
      })

      const outcome = await raced(
        `BEFORE DELETE ON notifications FOR EACH ROW WHEN (OLD.id = '${deletedFirst}')`,
        purge(userId),
        startPush([startedFirst, deletedFirst])
      )

      expect(outcome).toEqual({
        paused: 1,
        first: 'Success',
        second: 'Success',
        deadlocks: 0,
      })
      expect(await leftOf(userId)).toEqual({ accounts: 0, deadLetters: 0 })
    })

    // Postgres reads two ids of a large table through the primary key, in id
    // order. It reads them of a small one in the order they were written,
    // which is the order of the purge. This makes the transaction read a
    // small table as it reads a large one.
    const readingByThePrimaryKey = Effect.flatMap(SqlClient.SqlClient, (sql) =>
      Effect.andThen(
        sql`SET LOCAL enable_seqscan = off`,
        sql`SET LOCAL enable_bitmapscan = off`
      )
    )

    const WRITES = {
      deferUntil: (delivery, ids) =>
        delivery.deferUntil(
          Array.map(ids, (id) => ({ id, until: new Date() })),
          Option.some(THIS_DEQUEUE.deliveryClaim)
        ),
      markManyAsSent: (delivery, ids) =>
        delivery.markManyAsSent(
          Array.map(ids, (id) => ({ id, title: 'Tip', body: 'Rotate' }))
        ),
      markManyAsFailed: (delivery, ids) =>
        delivery.markManyAsFailed(ids, 'the push failed'),
      setQueuedContent: (delivery, ids) =>
        delivery.setQueuedContent(ids, 'Tip', 'Rotate'),
      deleteByIds: (delivery, ids) =>
        Effect.andThen(readingByThePrimaryKey, delivery.deleteByIds(ids)),
    } satisfies Record<
      string,
      (
        delivery: NotificationDelivery['Service'],
        ids: ReadonlyArray<string>
      ) => Effect.Effect<unknown, SqlError, Transaction | SqlClient.SqlClient>
    >

    const purgedWhileWriting = async (
      write: keyof typeof WRITES,
      schedule: { deletedFirst: Date; writtenFirst: Date }
    ) => {
      const userId = await aUserWithADevice()
      const deletedFirst = await aQueuedPush(userId, {
        id: anIdStarting('f'),
        scheduledAt: schedule.deletedFirst,
        ...THIS_DEQUEUE,
      })
      const writtenFirst = await aQueuedPush(userId, {
        id: anIdStarting('0'),
        scheduledAt: schedule.writtenFirst,
        ...THIS_DEQUEUE,
      })

      const outcome = await raced(
        `BEFORE DELETE ON notifications FOR EACH ROW WHEN (OLD.id = '${deletedFirst}')`,
        purge(userId),
        () =>
          endingOf(
            transactQuietly(
              Effect.flatMap(NotificationDelivery, (delivery) =>
                WRITES[write](delivery, [writtenFirst, deletedFirst])
              )
            )
          )
      )
      return { ...outcome, left: await leftOf(userId) }
    }

    const PURGED_AROUND_THE_WRITE = {
      paused: 1,
      first: 'Success',
      second: 'Success',
      deadlocks: 0,
      left: { accounts: 0, deadLetters: 0 },
    }

    // An update of queued rows reads them through the index on status and
    // schedule, so it locks the row scheduled first before the row the purge
    // deleted first.
    it.each([
      'deferUntil',
      'markManyAsSent',
      'markManyAsFailed',
      'setQueuedContent',
    ] as const)(
      'purges the account while %s writes the two rows of a message, of which the purge has deleted the one scheduled last',
      async (write) => {
        expect(
          await purgedWhileWriting(write, {
            deletedFirst: new Date(Date.now() - MINUTE),
            writtenFirst: new Date(Date.now() - 9 * MINUTE),
          })
        ).toEqual(PURGED_AROUND_THE_WRITE)
      }
    )

    it('purges the account while deleteByIds deletes the two rows of a message through the primary key, of which the purge has deleted one', async () => {
      const now = new Date()
      expect(
        await purgedWhileWriting('deleteByIds', {
          deletedFirst: now,
          writtenFirst: now,
        })
      ).toEqual(PURGED_AROUND_THE_WRITE)
    })

    const RELEASES_AND_SWEEPS = {
      releaseUnclaimed: {
        heldBy: {},
        leaves: 'pending',
        move: (delivery, ids) => delivery.releaseUnclaimed(ids),
      },
      releaseUnclaimedOlderThan: {
        heldBy: {},
        leaves: 'pending',
        move: (delivery) => delivery.releaseUnclaimedOlderThan(new Date()),
      },
      failAbandonedDeliveries: {
        heldBy: THIS_DEQUEUE,
        leaves: 'failed',
        move: (delivery) =>
          delivery.failAbandonedDeliveries(
            new Date(),
            'delivery not confirmed'
          ),
      },
    } satisfies Record<
      string,
      {
        heldBy: Partial<typeof THIS_DEQUEUE>
        leaves: 'pending' | 'failed'
        move: (
          delivery: NotificationDelivery['Service'],
          ids: ReadonlyArray<string>
        ) => Effect.Effect<unknown, SqlError, Transaction>
      }
    >

    const statusOf = async (id: string) => {
      const [row] = await db
        .select({ status: schema.notifications.status })
        .from(schema.notifications)
        .where(eq(schema.notifications.id, id))
      return row?.status
    }

    it.each(Object.entries(RELEASES_AND_SWEEPS))(
      'purges the account while %s moves its two stale rows, of which the purge has deleted the one scheduled last, and a stale row of another account',
      async (_name, { heldBy, leaves, move }) => {
        const userId = await aUserWithADevice()
        const deletedFirst = await aQueuedPush(userId, {
          id: anIdStarting('f'),
          scheduledAt: new Date(Date.now() - 3 * MINUTE),
          ...heldBy,
        })
        const movedFirst = await aQueuedPush(userId, {
          id: anIdStarting('0'),
          scheduledAt: new Date(Date.now() - 9 * MINUTE),
          ...heldBy,
        })
        const ofAnotherAccount = await aQueuedPush(await aUserWithADevice(), {
          id: anIdStarting('8'),
          ...heldBy,
        })

        const outcome = await raced(
          `BEFORE DELETE ON notifications FOR EACH ROW WHEN (OLD.id = '${deletedFirst}')`,
          purge(userId),
          () =>
            endingOf(
              transactQuietly(
                Effect.flatMap(NotificationDelivery, (delivery) =>
                  move(delivery, [movedFirst, ofAnotherAccount, deletedFirst])
                )
              )
            )
        )

        expect({
          ...outcome,
          left: await leftOf(userId),
          ofAnotherAccount: await statusOf(ofAnotherAccount),
        }).toEqual({ ...PURGED_AROUND_THE_WRITE, ofAnotherAccount: leaves })
      }
    )

    it.each(Object.entries(RELEASES_AND_SWEEPS))(
      'purges the account while %s holds the first of its stale rows and waits for the next',
      async (_name, { heldBy, move }) => {
        const userId = await aUserWithADevice()
        // The purge deletes the last row, then waits for the first. The move
        // holds the first, then waits for the last.
        const last = await aQueuedPush(userId, {
          id: anIdStarting('f'),
          scheduledAt: new Date(Date.now() - 3 * MINUTE),
          ...heldBy,
        })
        const first = await aQueuedPush(userId, {
          id: anIdStarting('0'),
          scheduledAt: new Date(Date.now() - 9 * MINUTE),
          ...heldBy,
        })
        const next = await aQueuedPush(userId, {
          id: anIdStarting('8'),
          scheduledAt: new Date(Date.now() - 6 * MINUTE),
          ...heldBy,
        })

        const outcome = await racedBehindARow(
          next,
          () =>
            endingOf(
              transactQuietly(
                Effect.flatMap(NotificationDelivery, (delivery) =>
                  move(delivery, [first, next, last])
                )
              )
            ),
          purge(userId)
        )

        expect({ ...outcome, left: await leftOf(userId) }).toEqual(
          PURGED_AROUND_THE_WRITE
        )
      }
    )

    const SWEEPS = {
      releaseUnclaimedOlderThan: {
        heldBy: {},
        leaves: 'pending',
        sweep: (delivery, staleBefore) =>
          delivery.releaseUnclaimedOlderThan(staleBefore),
      },
      failAbandonedDeliveries: {
        heldBy: THIS_DEQUEUE,
        leaves: 'failed',
        sweep: (delivery, staleBefore) =>
          delivery.failAbandonedDeliveries(
            staleBefore,
            'delivery not confirmed'
          ),
      },
    } satisfies Record<
      string,
      {
        heldBy: Partial<typeof THIS_DEQUEUE>
        leaves: 'pending' | 'failed'
        sweep: (
          delivery: NotificationDelivery['Service'],
          staleBefore: Date
        ) => Effect.Effect<number, SqlError, Transaction>
      }
    >

    /** Whether `running` ended before it locked the notification `id`. */
    const endedBeforeHolding = async (
      running: Promise<unknown>,
      id: string
    ) => {
      const ended = new AbortController()
      void running.finally(() => ended.abort())
      for (const _ of Array.range(1, 200)) {
        if (ended.signal.aborted) return true
        const { rowCount } = await pool.query(
          'SELECT 1 FROM notifications WHERE id = $1 FOR UPDATE SKIP LOCKED',
          [id]
        )
        if (!rowCount) return false
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      return false
    }

    /**
     * Runs a sweep behind the account of the one row that is stale when it
     * reads, turns every other row stale while it waits, and then purges
     * `purged`. `seeded` gives the rows that turn stale: the purge deletes
     * the last of them, then `first`, and a sweep that locks them holds
     * `first`, then waits for `next`.
     */
    const sweptBehindAnAccount = async (
      { heldBy, sweep }: (typeof SWEEPS)[keyof typeof SWEEPS],
      seeded: (
        awaited: string
      ) => Promise<{ purged: string; first: string; next: string }>
    ) => {
      const staleBefore = new Date(Date.now() - 5 * MINUTE)
      const stale = {
        queuedAt: new Date(Date.now() - 10 * MINUTE),
        ...heldBy,
      }
      const swept = () =>
        runtime
          .runPromiseExit(
            transactQuietly(
              Effect.flatMap(NotificationDelivery, (delivery) =>
                sweep(delivery, staleBefore)
              )
            )
          )
          .then((exit) => (Exit.isSuccess(exit) ? exit.value : exit._tag))

      const awaited = await aUserWithADevice()
      const staleAtTheRead = await aQueuedPush(awaited, stale)
      const { purged, first, next } = await seeded(awaited)

      const before = await deadlocks(pool)
      const account = await pool.connect()
      const row = await pool.connect()
      try {
        await account.query('BEGIN')
        await account.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [
          awaited,
        ])

        const sweeping = swept()
        const sweepWaited = await sessionsWaitingForALock(pool, 1)
        await pool.query(
          'UPDATE notifications SET queued_at = $1 WHERE id <> $2',
          [stale.queuedAt, staleAtTheRead]
        )
        await row.query('BEGIN')
        await row.query(
          'SELECT 1 FROM notifications WHERE id = $1 FOR UPDATE',
          [next]
        )
        await account.query('COMMIT')
        const sweepEnded = await endedBeforeHolding(sweeping, first)

        const purging = purge(purged)()
        const ended = new AbortController()
        void purging.finally(() => ended.abort())
        await sessionsWaitingForALock(pool, sweepEnded ? 1 : 2, ended.signal)
        await row.query('COMMIT')

        return {
          swept,
          seen: {
            sweepWaited,
            moved: await sweeping,
            purge: await purging,
            deadlocks: (await deadlocks(pool)) - before,
            left: await leftOf(purged),
            staleAtTheRead: await statusOf(staleAtTheRead),
          },
        }
      } finally {
        await account.query('ROLLBACK').finally(() => account.release())
        await row.query('ROLLBACK').finally(() => row.release())
      }
    }

    it.each(Object.entries(SWEEPS))(
      'purges an account whose rows turn stale while %s waits for the account of another, and leaves those rows and a late row of a third account to the next sweep',
      async (_name, entry) => {
        const { heldBy, leaves } = entry
        const late = await aQueuedPush(await aUserWithADevice(), heldBy)

        const { swept, seen } = await sweptBehindAnAccount(entry, async () => {
          const purged = await aUserWithADevice()
          await aQueuedPush(purged, { id: anIdStarting('f'), ...heldBy })
          const first = await aQueuedPush(purged, {
            id: anIdStarting('0'),
            ...heldBy,
          })
          const next = await aQueuedPush(purged, {
            id: anIdStarting('8'),
            ...heldBy,
          })
          return { purged, first, next }
        })

        expect({ ...seen, late: await statusOf(late) }).toEqual({
          sweepWaited: 1,
          moved: 1,
          purge: 'Success',
          deadlocks: 0,
          left: { accounts: 0, deadLetters: 0 },
          staleAtTheRead: leaves,
          late: 'queued',
        })
        expect({ moved: await swept(), late: await statusOf(late) }).toEqual({
          moved: 1,
          late: leaves,
        })
      }
    )

    it('names a plant that is left in the dead letter of a push failed for the last time when the first plant of the message is removed', async () => {
      const userId = await aUserWithADevice()
      const removed = await aPlantRemovedBeforeItsMessageArrives(userId)
      const plantId = await aPlantOf(userId)
      const id = await aQueuedPush(userId, {
        type: 'plant_anniversary',
        plantId,
        retryCount: 2,
      })
      const messageId = `exhausted-${id}`

      expect(await consumed(messageId, userId, id, [removed, plantId])).toEqual(
        { ending: 'Success', acked: 1 }
      )
      expect(await recordedFor(messageId, id)).toEqual({
        status: 'failed',
        deadLetters: [{ plantId }],
      })
    })

    it('names a plant that is left in the dead letter of an unconfirmed earlier push when the first plant of the message is removed', async () => {
      const userId = await aUserWithADevice()
      const removed = await aPlantRemovedBeforeItsMessageArrives(userId)
      const plantId = await aPlantOf(userId)
      const messageId = `redelivered-${crypto.randomUUID()}`
      const id = await aQueuedPush(userId, {
        type: 'plant_anniversary',
        plantId,
        deliveryMessageId: messageId,
        deliveryClaim: 'the-dequeue-before',
        pushStartedAt: new Date(Date.now() - MINUTE),
      })

      expect(await consumed(messageId, userId, id, [removed, plantId])).toEqual(
        { ending: 'Success', acked: 1 }
      )
      expect(await recordedFor(messageId, id)).toEqual({
        status: 'failed',
        deadLetters: [{ plantId }],
      })
    })

    it('removes the plant the dead letter names in place of a removed first plant while the worker is about to write it', async () => {
      const userId = await aUserWithADevice()
      const removed = await aPlantRemovedBeforeItsMessageArrives(userId)
      const plantId = await aPlantOf(userId)
      const id = await aQueuedPush(userId, {
        type: 'plant_anniversary',
        plantId,
        retryCount: 2,
      })
      const messageId = `exhausted-${id}`

      const outcome = await deleteWhileTheWorkerIsPaused(
        userId,
        () => consumed(messageId, userId, id, [removed, plantId]),
        remove(userId, plantId)
      )

      expect(outcome).toEqual({
        paused: 1,
        worker: { ending: 'Success', acked: 1 },
        delete: 'Success',
        deadlocks: 0,
      })
      expect(await plantsLeft(plantId)).toBe(0)
      // The removal ran after the dead letter was written under the plant: it
      // deleted the notification and set `plant_id` to null.
      expect(await recordedFor(messageId, id)).toEqual({
        status: undefined,
        deadLetters: [{ plantId: null }],
      })
    })

    it('names no plant in the dead letter of a message whose every plant is removed', async () => {
      const userId = await aUserWithADevice()
      const removed = await aPlantRemovedBeforeItsMessageArrives(userId)
      const id = await aQueuedPush(userId, { retryCount: 2 })
      const messageId = `exhausted-${id}`

      expect(await consumed(messageId, userId, id, [removed])).toEqual({
        ending: 'Success',
        acked: 1,
      })
      expect(await recordedFor(messageId, id)).toEqual({
        status: 'failed',
        deadLetters: [{ plantId: null }],
      })
    })

    const aPlantOnACanopyOf = async (
      ownerId: string,
      memberIds: ReadonlyArray<string> = []
    ) => {
      const [canopy] = await db
        .insert(schema.canopies)
        .values({ name: 'Home' })
        .returning({ id: schema.canopies.id })
      if (!canopy) throw new Error('canopy insert returned nothing')
      await db.insert(schema.canopyMembers).values([
        { canopyId: canopy.id, userId: ownerId, role: 'owner' },
        ...Array.map(memberIds, (userId) => ({
          canopyId: canopy.id,
          userId,
          role: 'member' as const,
        })),
      ])
      const [plant] = await db
        .insert(schema.plants)
        .values({
          canopyId: canopy.id,
          createdByUserId: ownerId,
          name: 'Shared fern',
          health: 'HEALTHY',
          humidityRating: Rating.make(3),
          lightingRating: Rating.make(3),
          petToxicityRating: Rating.make(1),
          wateringRating: Rating.make(3),
        })
        .returning({ id: schema.plants.id })
      if (!plant) throw new Error('plant insert returned nothing')
      return plant.id
    }

    const aMemberWithAPlantOnTheirCanopy = async (
      seat: 'beside the owner' | 'alone' = 'beside the owner'
    ) => {
      const userId = await aUserWithADevice()
      const plantId =
        seat === 'alone'
          ? await aPlantOnACanopyOf(userId)
          : await aPlantOnACanopyOf(await aUserWithADevice(), [userId])
      return { userId, plantId }
    }

    it('purges a canopy member while the worker claims the two rows of a message, of which the purge has deleted the one on a canopy plant', async () => {
      const { userId, plantId } = await aMemberWithAPlantOnTheirCanopy()
      const onCanopyPlant = await aQueuedPush(userId, {
        id: anIdStarting('f'),
        type: 'nudge_to_water',
        plantId,
      })
      const claimedFirst = await aQueuedPush(userId, { id: anIdStarting('0') })

      const outcome = await raced(
        `BEFORE DELETE ON notifications FOR EACH ROW WHEN (OLD.id = '${onCanopyPlant}')`,
        purge(userId),
        () =>
          consumedAll(`claimed-${crypto.randomUUID()}`, userId, [
            claimedFirst,
            onCanopyPlant,
          ])
      )

      expect(outcome).toEqual({
        paused: 1,
        first: 'Success',
        second: { ending: 'Success', acked: 1 },
        deadlocks: 0,
      })
      expect(await leftOf(userId)).toEqual({ accounts: 0, deadLetters: 0 })
    })

    const DELIVERY_MOVES = {
      claimForDelivery: (delivery, ids) =>
        delivery.claimForDelivery(ids, {
          messageId: THIS_DEQUEUE.deliveryMessageId,
          claim: THIS_DEQUEUE.deliveryClaim,
        }),
      startPush: (delivery, ids) =>
        delivery.startPush(ids, THIS_DEQUEUE.deliveryClaim),
      deferUntil: (delivery, ids) =>
        delivery.deferUntil(
          Array.map(ids, (id) => ({ id, until: new Date() })),
          Option.some(THIS_DEQUEUE.deliveryClaim)
        ),
      markManyAsSent: (delivery, ids) =>
        delivery.markManyAsSent(
          Array.map(ids, (id) => ({ id, title: 'Tip', body: 'Rotate' }))
        ),
      markManyAsFailed: (delivery, ids) =>
        delivery.markManyAsFailed(ids, 'the push failed'),
      setQueuedContent: (delivery, ids) =>
        delivery.setQueuedContent(ids, 'Tip', 'Rotate'),
      deleteByIds: (delivery, ids) => delivery.deleteByIds(ids),
    } satisfies Record<
      string,
      (
        delivery: NotificationDelivery['Service'],
        ids: ReadonlyArray<string>
      ) => Effect.Effect<unknown, SqlError, Transaction>
    >

    it.each(Object.entries(DELIVERY_MOVES))(
      'purges a canopy member while %s writes the one row of a message, on a canopy plant',
      async (_move, write) => {
        const { userId, plantId } = await aMemberWithAPlantOnTheirCanopy()
        const onCanopyPlant = await aQueuedPush(userId, {
          type: 'nudge_to_water',
          plantId,
          ...THIS_DEQUEUE,
        })

        const outcome = await raced(
          `BEFORE DELETE ON notifications FOR EACH ROW WHEN (OLD.id = '${onCanopyPlant}')`,
          purge(userId),
          () =>
            endingOf(
              transactQuietly(
                Effect.flatMap(NotificationDelivery, (delivery) =>
                  write(delivery, [onCanopyPlant])
                )
              )
            )
        )

        expect(outcome).toEqual({
          paused: 1,
          first: 'Success',
          second: 'Success',
          deadlocks: 0,
        })
        expect(await leftOf(userId)).toEqual({ accounts: 0, deadLetters: 0 })
      }
    )

    const onVacation = (userId: string) =>
      db
        .update(schema.users)
        .set({
          vacationStatus: 'active',
          vacationStart: new Date(Date.now() - 24 * 60 * MINUTE),
          vacationEnd: new Date(Date.now() + 5 * 24 * 60 * MINUTE),
        })
        .where(eq(schema.users.id, userId))

    const aPendingPush = (userId: string) =>
      aQueuedPush(userId, { status: 'pending', queuedAt: null })

    it.each(Object.entries(DELIVERY_MOVES))(
      'purges an account on vacation while %s writes the one row of a message, which the vacation mutes and no message holds yet',
      async (_move, write) => {
        const userId = await aUserWithADevice()
        await onVacation(userId)
        const muted = await aPendingPush(userId)

        const outcome = await raced(
          `BEFORE DELETE ON notifications FOR EACH ROW WHEN (OLD.id = '${muted}')`,
          purge(userId),
          () =>
            endingOf(
              transactQuietly(
                Effect.flatMap(NotificationDelivery, (delivery) =>
                  write(delivery, [muted])
                )
              )
            )
        )

        expect(outcome).toEqual({
          paused: 1,
          first: 'Success',
          second: 'Success',
          deadlocks: 0,
        })
        expect(await leftOf(userId)).toEqual({ accounts: 0, deadLetters: 0 })
      }
    )

    it.each(['beside the owner', 'alone'] as const)(
      'purges a canopy member on vacation, %s in the canopy, and locks no notification of theirs before it deletes the account',
      async (seat) => {
        const { userId, plantId } = await aMemberWithAPlantOnTheirCanopy(seat)
        await onVacation(userId)
        const notifications = [
          await aQueuedPush(userId, { type: 'nudge_to_water', plantId }),
          await aQueuedPush(userId, {}),
          await aPendingPush(userId),
        ]

        const outcome = await raced(
          `BEFORE DELETE ON users FOR EACH ROW WHEN (OLD.id = '${userId}')`,
          purge(userId),
          async () => {
            const { rows } = await pool.query<{ id: string }>(
              'SELECT id FROM notifications WHERE user_id = $1 FOR UPDATE SKIP LOCKED',
              [userId]
            )
            return Array.map(rows, (row) => row.id).sort()
          }
        )

        expect(outcome).toEqual({
          paused: 1,
          first: 'Success',
          second: [...notifications].sort(),
          deadlocks: 0,
        })
        expect(await leftOf(userId)).toEqual({ accounts: 0, deadLetters: 0 })
      }
    )
    const HELD_MOVES = {
      claimForDelivery: {
        heldBy: THIS_DEQUEUE,
        move: DELIVERY_MOVES.claimForDelivery,
      },
      startPush: { heldBy: THIS_DEQUEUE, move: DELIVERY_MOVES.startPush },
      deferUntil: { heldBy: THIS_DEQUEUE, move: DELIVERY_MOVES.deferUntil },
      markManyAsSent: {
        heldBy: THIS_DEQUEUE,
        move: DELIVERY_MOVES.markManyAsSent,
      },
      markManyAsFailed: {
        heldBy: THIS_DEQUEUE,
        move: DELIVERY_MOVES.markManyAsFailed,
      },
      setQueuedContent: {
        heldBy: THIS_DEQUEUE,
        move: DELIVERY_MOVES.setQueuedContent,
      },
      deleteByIds: { heldBy: THIS_DEQUEUE, move: DELIVERY_MOVES.deleteByIds },
      ...RELEASES_AND_SWEEPS,
    } satisfies Record<
      string,
      {
        heldBy: Partial<typeof THIS_DEQUEUE>
        move: (
          delivery: NotificationDelivery['Service'],
          ids: ReadonlyArray<string>
        ) => Effect.Effect<unknown, SqlError, Transaction>
      }
    >

    /**
     * An owner with two plants, and the reminders a caretaker has on them.
     * The purge of the owner deletes its plants in the order they were
     * added, and with each plant its reminders. So it deletes `last` first,
     * where a move takes `first`, then `next`, then `last`: by id, by
     * schedule and by the order they were written.
     */
    const remindersOnThePlantsOf = async (
      owner: string,
      caretaker: string,
      heldBy: Partial<typeof THIS_DEQUEUE>
    ) => {
      const deletedFirst = await aPlantOf(owner)
      const deletedLast = await aPlantOf(owner)
      const first = await aQueuedPush(caretaker, {
        id: anIdStarting('0'),
        type: 'watering_reminder',
        plantId: deletedLast,
        scheduledAt: new Date(Date.now() - 9 * MINUTE),
        ...heldBy,
      })
      const next = await aQueuedPush(caretaker, {
        id: anIdStarting('8'),
        type: 'misting_reminder',
        plantId: deletedLast,
        scheduledAt: new Date(Date.now() - 6 * MINUTE),
        ...heldBy,
      })
      const last = await aQueuedPush(caretaker, {
        id: anIdStarting('f'),
        type: 'watering_reminder',
        plantId: deletedFirst,
        scheduledAt: new Date(Date.now() - 3 * MINUTE),
        ...heldBy,
      })
      return { plants: [deletedFirst, deletedLast], first, next, last }
    }

    const aCaretakerWithRemindersOnThePlantsOfAnOwner = async (
      heldBy: Partial<typeof THIS_DEQUEUE>
    ) => {
      const owner = await aUserWithADevice()
      const caretaker = await aUserWithADevice()
      return {
        owner,
        caretaker,
        ...(await remindersOnThePlantsOf(owner, caretaker, heldBy)),
      }
    }

    const notificationsOf = async (userId: string) => {
      const rows = await db
        .select({ id: schema.notifications.id })
        .from(schema.notifications)
        .where(eq(schema.notifications.userId, userId))
      return rows.length
    }

    it.each(Object.entries(HELD_MOVES))(
      'purges an owner while %s moves the reminders a caretaker has on their plants, of which the purge has deleted one',
      async (_name, { heldBy, move }) => {
        const { owner, caretaker, first, next, last } =
          await aCaretakerWithRemindersOnThePlantsOfAnOwner(heldBy)

        const outcome = await raced(
          `BEFORE DELETE ON notifications FOR EACH ROW WHEN (OLD.id = '${last}')`,
          purge(owner),
          () =>
            endingOf(
              transactQuietly(
                Effect.flatMap(NotificationDelivery, (delivery) =>
                  move(delivery, [first, next, last])
                )
              )
            )
        )

        expect({
          ...outcome,
          left: await leftOf(owner),
          accountOfTheCaretaker: (await leftOf(caretaker)).accounts,
          remindersOfTheCaretaker: await notificationsOf(caretaker),
        }).toEqual({
          ...PURGED_AROUND_THE_WRITE,
          accountOfTheCaretaker: 1,
          remindersOfTheCaretaker: 0,
        })
      }
    )

    it.each(Object.entries(HELD_MOVES))(
      'purges an owner while %s holds the first of the reminders a caretaker has on their plants and waits for the next',
      async (_name, { heldBy, move }) => {
        const { owner, caretaker, first, next, last } =
          await aCaretakerWithRemindersOnThePlantsOfAnOwner(heldBy)

        const outcome = await racedBehindARow(
          next,
          () =>
            endingOf(
              transactQuietly(
                Effect.flatMap(NotificationDelivery, (delivery) =>
                  move(delivery, [first, next, last])
                )
              )
            ),
          purge(owner)
        )

        expect({
          ...outcome,
          left: await leftOf(owner),
          accountOfTheCaretaker: (await leftOf(caretaker)).accounts,
          remindersOfTheCaretaker: await notificationsOf(caretaker),
        }).toEqual({
          ...PURGED_AROUND_THE_WRITE,
          accountOfTheCaretaker: 1,
          remindersOfTheCaretaker: 0,
        })
      }
    )

    it.each(Object.entries(SWEEPS))(
      'purges an owner on whose plants reminders of a caretaker turn stale while %s waits for the account of the caretaker, and leaves those reminders to the purge',
      async (_name, entry) => {
        const { swept, seen } = await sweptBehindAnAccount(
          entry,
          async (caretaker) => {
            const owner = await aUserWithADevice()
            const { first, next } = await remindersOnThePlantsOf(
              owner,
              caretaker,
              entry.heldBy
            )
            return { purged: owner, first, next }
          }
        )

        expect(seen).toEqual({
          sweepWaited: 1,
          moved: 1,
          purge: 'Success',
          deadlocks: 0,
          left: { accounts: 0, deadLetters: 0 },
          staleAtTheRead: entry.leaves,
        })
        expect(await swept()).toBe(0)
      }
    )

    it.each(Object.entries(SWEEPS))(
      'purges an owner on whose plants reminders of a caretaker turn stale while %s waits for the account of the caretaker, who has a stale reminder on a canopy plant, and moves that one only',
      async (_name, entry) => {
        const { heldBy, leaves } = entry
        const onACanopyPlant = { id: '' }

        const { swept, seen } = await sweptBehindAnAccount(
          entry,
          async (caretaker) => {
            onACanopyPlant.id = await aQueuedPush(caretaker, {
              type: 'nudge_to_water',
              plantId: await aPlantOnACanopyOf(caretaker),
              queuedAt: new Date(Date.now() - 10 * MINUTE),
              ...heldBy,
            })
            const owner = await aUserWithADevice()
            const { first, next } = await remindersOnThePlantsOf(
              owner,
              caretaker,
              heldBy
            )
            return { purged: owner, first, next }
          }
        )

        expect({
          ...seen,
          onACanopyPlant: await statusOf(onACanopyPlant.id),
        }).toEqual({
          sweepWaited: 1,
          moved: 2,
          purge: 'Success',
          deadlocks: 0,
          left: { accounts: 0, deadLetters: 0 },
          staleAtTheRead: leaves,
          onACanopyPlant: leaves,
        })
        expect(await swept()).toBe(0)
      }
    )

    it('purges an owner whose plants a caretaker tends, and locks no reminder of the caretaker before it deletes the account', async () => {
      const { owner, caretaker, plants, first, next, last } =
        await aCaretakerWithRemindersOnThePlantsOfAnOwner({})
      const [delegation] = await db
        .insert(schema.careDelegations)
        .values({
          ownerId: owner,
          caretakerId: caretaker,
          status: 'active',
          startDate: new Date(Date.now() - 24 * 60 * MINUTE),
          endDate: new Date(Date.now() + 5 * 24 * 60 * MINUTE),
        })
        .returning({ id: schema.careDelegations.id })
      if (!delegation) throw new Error('delegation insert returned nothing')
      await db.insert(schema.delegationPlants).values(
        Array.map(plants, (plantId) => ({
          delegationId: delegation.id,
          plantId,
        }))
      )

      const outcome = await raced(
        `BEFORE DELETE ON users FOR EACH ROW WHEN (OLD.id = '${owner}')`,
        purge(owner),
        async () => {
          const { rows } = await pool.query<{ id: string }>(
            'SELECT id FROM notifications WHERE user_id = $1 FOR UPDATE SKIP LOCKED',
            [caretaker]
          )
          return Array.map(rows, (row) => row.id).sort()
        }
      )

      expect(outcome).toEqual({
        paused: 1,
        first: 'Success',
        second: [first, next, last].sort(),
        deadlocks: 0,
      })
      expect(await leftOf(owner)).toEqual({ accounts: 0, deadLetters: 0 })
    })

    const DEADLOCKED_AND_RETRIED = {
      paused: 1,
      first: 'Success',
      second: 'Success',
      deadlocks: 1,
    }

    it('purges an owner who has deleted one plant while the worker holds the plants a message of a caretaker names, and both end well after the deadlock', async () => {
      const owner = await aUserWithADevice()
      const caretaker = await aUserWithADevice()
      const aPlantWithId = async (id: string) => {
        await db.insert(schema.plants).values({
          id,
          userId: owner,
          createdByUserId: owner,
          name: 'Fern',
          health: 'HEALTHY',
          humidityRating: Rating.make(3),
          lightingRating: Rating.make(3),
          petToxicityRating: Rating.make(1),
          wateringRating: Rating.make(3),
        })
        return id
      }
      // The purge deletes the plants in the order they were added. The hold
      // takes them by id.
      const deletedFirst = await aPlantWithId(anIdStarting('f'))
      const pausedAt = await aPlantWithId(anIdStarting('8'))
      const heldFirst = await aPlantWithId(anIdStarting('0'))

      const outcome = await raced(
        `BEFORE DELETE ON plants FOR EACH ROW WHEN (OLD.id = '${pausedAt}')`,
        purge(owner),
        () =>
          endingOf(
            transactQuietly(
              Effect.flatMap(DeadLetterRepository, (deadLetters) =>
                deadLetters.holdNamed({
                  userId: caretaker,
                  plantIds: [heldFirst, deletedFirst],
                })
              )
            )
          )
      )

      expect({
        ...outcome,
        left: await leftOf(owner),
        accountOfTheCaretaker: (await leftOf(caretaker)).accounts,
      }).toEqual({
        ...DEADLOCKED_AND_RETRIED,
        left: { accounts: 0, deadLetters: 0 },
        accountOfTheCaretaker: 1,
      })
    })

    it('purges an owner when the purge is the one Postgres ends, having waited first for a plant the worker holds', async () => {
      const owner = await aUserWithADevice()
      const caretaker = await aUserWithADevice()
      const deletedFirst = await aPlantOf(owner)
      const heldFirst = await aPlantOf(owner)
      const before = await deadlocks(pool)
      const gate = await pool.connect()

      try {
        await gate.query('SELECT pg_advisory_lock($1, 0)', [PAUSE_KEYSPACE])
        const seen = await inTurn(
          () =>
            endingOf(
              transactQuietly(
                Effect.gen(function* () {
                  const deadLetters = yield* DeadLetterRepository
                  const sql = yield* SqlClient.SqlClient
                  yield* deadLetters.holdNamed({
                    userId: caretaker,
                    plantIds: [heldFirst],
                  })
                  yield* sql`SELECT pg_advisory_xact_lock(${PAUSE_KEYSPACE}, 0)`
                  yield* deadLetters.holdNamed({
                    userId: caretaker,
                    plantIds: [deletedFirst],
                  })
                })
              )
            ),
          purge(owner),
          () => gate.query('SELECT pg_advisory_unlock_all()')
        )

        expect({
          ...seen,
          deadlocks: (await deadlocks(pool)) - before,
          left: await leftOf(owner),
        }).toEqual({
          ...DEADLOCKED_AND_RETRIED,
          left: { accounts: 0, deadLetters: 0 },
        })
      } finally {
        await gate.query('SELECT pg_advisory_unlock_all()')
        gate.release()
      }
    })

    // On a table this small deleteByIds takes the rows in the order they were
    // written, as the removal does, so those two do not cross here.
    const { deleteByIds: _sameOrderAsTheRemoval, ...CROSSING_MOVES } =
      HELD_MOVES

    // Postgres ends the side whose deadlock check comes first: the one that
    // waited first, unless it checks later.
    const ENDED = {
      'the move': Effect.void,
      'the removal': Effect.asVoid(
        Effect.flatMap(
          SqlClient.SqlClient,
          (sql) => sql`SET LOCAL deadlock_timeout = '6s'`
        )
      ),
    }

    describe.each(Object.entries(ENDED))(
      'when Postgres ends %s',
      (_ended, theMoveChecksWhen) => {
        it.each(Object.entries(CROSSING_MOVES))(
          'removes a plant while %s moves its two reminders, of which the removal has deleted one, and both end well after the deadlock',
          async (_name, { heldBy, move }) => {
            const owner = await aUserWithADevice()
            const plantId = await aPlantOf(owner)
            // The removal deletes the reminders in the order they were
            // written. The move takes them by id.
            const deletedFirst = await aQueuedPush(owner, {
              id: anIdStarting('f'),
              type: 'watering_reminder',
              plantId,
              scheduledAt: new Date(Date.now() - 3 * MINUTE),
              ...heldBy,
            })
            const movedFirst = await aQueuedPush(owner, {
              id: anIdStarting('0'),
              type: 'misting_reminder',
              plantId,
              scheduledAt: new Date(Date.now() - 9 * MINUTE),
              ...heldBy,
            })

            const outcome = await raced(
              `BEFORE DELETE ON notifications FOR EACH ROW WHEN (OLD.id = '${deletedFirst}')`,
              remove(owner, plantId),
              () =>
                endingOf(
                  transactQuietly(
                    Effect.andThen(
                      theMoveChecksWhen,
                      Effect.flatMap(NotificationDelivery, (delivery) =>
                        move(delivery, [movedFirst, deletedFirst])
                      )
                    )
                  )
                )
            )

            expect({
              ...outcome,
              plants: await plantsLeft(plantId),
              reminders: await notificationsOf(owner),
            }).toEqual({
              ...DEADLOCKED_AND_RETRIED,
              plants: 0,
              reminders: 0,
            })
          }
        )
      }
    )
  }
)
