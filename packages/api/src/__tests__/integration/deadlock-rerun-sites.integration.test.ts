import { createMockMessageQueue } from '@lily/api/__tests__/mocks/message-queue'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { FollowRepositoryLive } from '@lily/api/repositories/follow.repository'
import { GiftCodeRepositoryLive } from '@lily/api/repositories/gift-code.repository'
import { NotificationRepositoryLive } from '@lily/api/repositories/notification.repository'
import { NotificationDeliveryLive } from '@lily/api/repositories/notification-delivery.repository'
import {
  SubscriptionRepository,
  SubscriptionRepositoryLive,
} from '@lily/api/repositories/subscription.repository'
import { UserRepositoryLive } from '@lily/api/repositories/user.repository'
import { RateLimiterServiceLive } from '@lily/api/services/rate-limiter/service'
import { sendNudge } from '@lily/api/services/social/endpoints/send-nudge'
import { redeemGiftCode } from '@lily/api/services/subscriptions/endpoints/redeem-gift-code'
import { PgLive } from '@lily/db'
import * as PgDrizzle from '@lily/db/effect-drizzle'
import * as schema from '@lily/db/schema'
import { eq, inArray } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import {
  ConfigProvider,
  Effect,
  Layer,
  ManagedRuntime,
  References,
} from 'effect'
import pg from 'pg'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

const { Pool } = pg

const makeLayer = () => {
  const DbLive = PgDrizzle.layer.pipe(
    Layer.provideMerge(
      PgLive.pipe(
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              DATABASE_URL: process.env.DATABASE_URL_TEST,
            })
          )
        )
      )
    )
  )
  return Layer.mergeAll(
    FollowRepositoryLive,
    GiftCodeRepositoryLive,
    NotificationRepositoryLive,
    NotificationDeliveryLive,
    RateLimiterServiceLive,
    SubscriptionRepositoryLive,
    UserRepositoryLive,
    createMockMessageQueue()
  ).pipe(Layer.provideMerge(DbLive))
}

describe.skipIf(!process.env.DATABASE_URL_TEST)(
  'A raw transaction Postgres ends to break a deadlock - Integration',
  () => {
    let pool: pg.Pool
    let db: ReturnType<typeof drizzle>
    let runtime: ManagedRuntime.ManagedRuntime<
      Layer.Success<ReturnType<typeof makeLayer>>,
      Layer.Error<ReturnType<typeof makeLayer>>
    >
    const userIds: string[] = []
    const codeIds: string[] = []

    beforeAll(async () => {
      pool = new Pool({ connectionString: process.env.DATABASE_URL_TEST })
      db = drizzle(pool, { schema })
      runtime = ManagedRuntime.make(makeLayer())
      await pool.query('CREATE SEQUENCE IF NOT EXISTS deadlock_site_runs')
    })

    afterEach(async () => {
      for (const table of [
        'notifications',
        'subscription_events',
        'usage_reservations',
      ]) {
        await pool.query(`DROP TRIGGER IF EXISTS deadlock_site ON ${table}`)
      }
      await pool.query('DROP FUNCTION IF EXISTS deadlock_site_first_run()')
    })

    afterAll(async () => {
      await db.delete(schema.rateLimits).where(
        inArray(
          schema.rateLimits.key,
          userIds.map((id) => `redeem-code:${id}`)
        )
      )
      await db.delete(schema.users).where(inArray(schema.users.id, userIds))
      await db
        .delete(schema.giftCodes)
        .where(inArray(schema.giftCodes.id, codeIds))
      await pool.query('DROP SEQUENCE IF EXISTS deadlock_site_runs')
      await runtime.dispose()
      await pool.end()
    })

    const aUser = async (name: string) => {
      const [user] = await db
        .insert(schema.users)
        .values({
          email: `deadlock-site-${crypto.randomUUID()}@example.com`,
          name,
          emailVerified: true,
        })
        .returning()
      if (!user) throw new Error('user insert returned no row')
      userIds.push(user.id)
      return user.id
    }

    /**
     * Postgres ends the transaction that first writes a row of `table` that
     * `guard` accepts, after the write, with the SQLSTATE of a deadlock.
     * Answers how many such writes ran.
     */
    const deadlockTheFirstWrite = async (
      table: string,
      event: 'INSERT' | 'UPDATE',
      guard: string
    ) => {
      await pool.query('ALTER SEQUENCE deadlock_site_runs RESTART')
      await pool.query(`
        CREATE FUNCTION deadlock_site_first_run() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
          IF ${guard} THEN
            IF nextval('deadlock_site_runs') = 1 THEN
              RAISE EXCEPTION 'deadlock detected' USING ERRCODE = '40P01';
            END IF;
          END IF;
          RETURN NULL;
        END $$`)
      await pool.query(
        `CREATE TRIGGER deadlock_site AFTER ${event} ON ${table} FOR EACH ROW EXECUTE FUNCTION deadlock_site_first_run()`
      )
      return async () => {
        const { rows } = await pool.query<{ runs: string }>(
          'SELECT CASE WHEN is_called THEN last_value ELSE 0 END AS runs FROM deadlock_site_runs'
        )
        return Number(rows[0]?.runs)
      }
    }

    const run = <A, E>(
      effect: Effect.Effect<A, E, Layer.Success<ReturnType<typeof makeLayer>>>
    ) =>
      runtime.runPromise(
        Effect.provideService(effect, References.MinimumLogLevel, 'None')
      )

    it('sends a nudge whose transaction Postgres ended, once', async () => {
      const sender = await aUser('Sender')
      const target = await aUser('Target')
      await db
        .insert(schema.userFollows)
        .values({ followerId: sender, followingId: target })
      const writes = await deadlockTheFirstWrite(
        'notifications',
        'INSERT',
        `NEW.user_id = '${target}'`
      )

      await expect(
        run(
          sendNudge({ targetUserId: target }).pipe(
            Effect.provide(
              createMockCurrentUser({ id: sender, name: 'Sender' })
            )
          )
        )
      ).resolves.toEqual({ success: true })

      expect(await writes()).toBe(2)
      const nudges = await db
        .select()
        .from(schema.userNudges)
        .where(eq(schema.userNudges.toUserId, target))
      const notifications = await db
        .select({ type: schema.notifications.type })
        .from(schema.notifications)
        .where(eq(schema.notifications.userId, target))
      expect(nudges).toHaveLength(1)
      expect(notifications).toEqual([{ type: 'nudge_to_water' }])
    })

    it('redeems a single-use gift code whose transaction Postgres ended, once', async () => {
      const userId = await aUser('Redeemer')
      const [code] = await db
        .insert(schema.giftCodes)
        .values({
          code: `GIFT-${crypto.randomUUID()}`.toUpperCase(),
          duration: '1m',
          maxUsages: 1,
        })
        .returning()
      if (!code) throw new Error('gift code insert returned no row')
      codeIds.push(code.id)
      const writes = await deadlockTheFirstWrite(
        'subscription_events',
        'INSERT',
        `NEW.user_id = '${userId}'`
      )

      await expect(
        run(redeemGiftCode(userId, code.code))
      ).resolves.toMatchObject({ tier: 'paid', status: 'active' })

      expect(await writes()).toBe(2)
      const [used] = await db
        .select({ currentUsages: schema.giftCodes.currentUsages })
        .from(schema.giftCodes)
        .where(eq(schema.giftCodes.id, code.id))
      const redemptions = await db
        .select()
        .from(schema.giftCodeRedemptions)
        .where(eq(schema.giftCodeRedemptions.giftCodeId, code.id))
      const events = await db
        .select({ eventType: schema.subscriptionEvents.eventType })
        .from(schema.subscriptionEvents)
        .where(eq(schema.subscriptionEvents.userId, userId))
      expect(used).toEqual({ currentUsages: 1 })
      expect(redemptions).toHaveLength(1)
      expect(events).toEqual([{ eventType: 'gift_code_redeemed' }])
    })

    const usageOf = async (userId: string) => {
      const [usage] = await db
        .select({ cardScansCount: schema.subscriptionUsage.cardScansCount })
        .from(schema.subscriptionUsage)
        .where(eq(schema.subscriptionUsage.userId, userId))
      const reservations = await pool.query<{ state: string }>(
        `SELECT r.state FROM usage_reservations r
         JOIN subscription_usage u ON u.id = r.usage_id
         WHERE u.user_id = $1`,
        [userId]
      )
      return { usage, states: reservations.rows.map((row) => row.state) }
    }

    const ofUser = (userId: string) =>
      `EXISTS (SELECT 1 FROM subscription_usage WHERE id = NEW.usage_id AND user_id = '${userId}')`

    it('reserves one unit when Postgres ended the reservation transaction', async () => {
      const userId = await aUser('Reserver')
      const writes = await deadlockTheFirstWrite(
        'usage_reservations',
        'INSERT',
        ofUser(userId)
      )

      const reserved = await run(
        Effect.flatMap(SubscriptionRepository, (repo) =>
          repo.reserveUsage(userId, 'cardScans', 5)
        )
      )

      expect(reserved).not.toBeNull()
      expect(await writes()).toBe(2)
      expect(await usageOf(userId)).toEqual({
        usage: { cardScansCount: 1 },
        states: ['reserved'],
      })
    })

    it('gives back one unit when Postgres ended the refund transaction', async () => {
      const userId = await aUser('Refunded')
      const reserved = await run(
        Effect.flatMap(SubscriptionRepository, (repo) =>
          repo.reserveUsage(userId, 'cardScans', 5)
        )
      )
      if (!reserved) throw new Error('reservation refused')
      const writes = await deadlockTheFirstWrite(
        'usage_reservations',
        'UPDATE',
        `NEW.state = 'refunded' AND ${ofUser(userId)}`
      )

      const released = await run(
        Effect.flatMap(SubscriptionRepository, (repo) =>
          repo.releaseUsage(reserved.reservationId)
        )
      )

      expect(released).toBe(true)
      expect(await writes()).toBe(2)
      expect(await usageOf(userId)).toEqual({
        usage: { cardScansCount: 0 },
        states: ['refunded'],
      })
    })
  }
)
