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
import { DeadLetterRepositoryLive } from '@lily/api/repositories/dead-letter.repository'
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
  Layer,
  ManagedRuntime,
  Option,
  References,
} from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import type { SqlError } from 'effect/sql/SqlError'
import pg from 'pg'
import { afterAll, beforeEach, describe, expect } from 'vitest'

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
export const PAUSE_KEYSPACE = 457_457

export const MINUTE = 60_000

export const THIS_DEQUEUE = {
  deliveryMessageId: 'this-message',
  deliveryClaim: 'this-dequeue',
}

export const SUITE =
  'A delete of what a dead letter names against the worker writing it - Integration'

// Postgres reads two ids of a large table through the primary key, in id
// order. Of a small one it may read them in the order they were written,
// which is the order of the purge. Which it does follows the statistics
// of the rows earlier cases wrote, and TRUNCATE keeps those. This makes
// the transaction read a small table as it reads a large one.
export const readingByThePrimaryKey = Effect.flatMap(
  SqlClient.SqlClient,
  (sql) =>
    Effect.andThen(
      sql`SET LOCAL enable_seqscan = off`,
      sql`SET LOCAL enable_bitmapscan = off`
    )
)

export const RELEASES_AND_SWEEPS = {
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
      delivery.failAbandonedDeliveries(new Date(), 'delivery not confirmed'),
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

export const DELIVERY_MOVES = {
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

export const HELD_MOVES = {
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

export const DEADLOCKED_AND_RETRIED = {
  paused: 1,
  first: 'Success',
  second: 'Success',
  deadlocks: 1,
}

/**
 * The database, the hooks and the helpers of a suite that races a delete with
 * the delivery of a message. Call it in the `describe` of the suite.
 */
export const deadLetterRaces = () => {
  const it = casesAwaitedToTheirEnd()
  // None of the three connects before its first query, so a skipped suite
  // opens nothing.
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL_TEST })
  const db = drizzle(pool, { schema })
  const runtime = ManagedRuntime.make(BaseLive)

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
    effect: Effect.Effect<A, E, Base | Layer.Success<ReturnType<typeof mocks>>>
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

  beforeEach(async () => {
    await db.execute(
      sql`TRUNCATE TABLE users, canopies, outbox, dead_letter_messages RESTART IDENTITY CASCADE`
    )
  })

  afterAll(async () => {
    await runtime.dispose()
    await pool.end()
  })

  const notificationsOf = async (userId: string) => {
    const rows = await db
      .select({ id: schema.notifications.id })
      .from(schema.notifications)
      .where(eq(schema.notifications.userId, userId))
    return rows.length
  }

  return {
    it,
    pool,
    db,
    runtime,
    endingOf,
    aUserWithADevice,
    aPlantOf,
    aQueuedPush,
    anIdStarting,
    consumedAll,
    consumed,
    consume,
    inTurn,
    raced,
    racedBehindARow,
    deleteWhileTheWorkerIsPaused,
    purge,
    remove,
    plantsLeft,
    recordedFor,
    aPlantRemovedBeforeItsMessageArrives,
    leftOf,
    notificationsOf,
  }
}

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

/**
 * Registers the cases that deadlock the removal of a plant with each move of
 * its reminders, for the one side Postgres ends. Each side is a suite of its
 * own: every case waits out a deadlock timeout, so the two sides together
 * take as long as a whole shard.
 */
export const removalDeadlockCases = (ended: keyof typeof ENDED) =>
  describe.skipIf(!process.env.DATABASE_URL_TEST)(SUITE, () => {
    const {
      it,
      endingOf,
      aUserWithADevice,
      aPlantOf,
      aQueuedPush,
      anIdStarting,
      raced,
      remove,
      plantsLeft,
      notificationsOf,
    } = deadLetterRaces()

    describe(`when Postgres ends ${ended}`, () => {
      it.each(Object.entries(HELD_MOVES))(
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
                  readingByThePrimaryKey.pipe(
                    Effect.andThen(ENDED[ended]),
                    Effect.andThen(
                      Effect.flatMap(NotificationDelivery, (delivery) =>
                        move(delivery, [movedFirst, deletedFirst])
                      )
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
    })
  })
