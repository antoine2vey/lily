import {
  NotificationRepository,
  NotificationRepositoryLive,
} from '@lily/api/repositories/notification.repository'
import { DrizzleLive, PgLive } from '@lily/db'
import * as schema from '@lily/db/schema'
import { Rating } from '@lily/shared'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Effect, Layer } from 'effect'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const { Pool } = pg

const DatabaseLive = NotificationRepositoryLive.pipe(
  Layer.provideMerge(DrizzleLive),
  Layer.provideMerge(PgLive)
)

const NOW = new Date('2026-12-26T10:00:00Z')
const daysAgo = (days: number) =>
  new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000)

describe.skipIf(!process.env.DATABASE_URL_TEST)(
  'Plants with a notification in a window - Integration',
  () => {
    let pool: pg.Pool
    let db: ReturnType<typeof drizzle<typeof schema>>

    beforeAll(async () => {
      pool = new Pool({ connectionString: process.env.DATABASE_URL_TEST })
      db = drizzle(pool, { schema })
    })

    afterAll(async () => {
      await pool.end()
    })

    beforeEach(async () => {
      await db.execute(sql`TRUNCATE TABLE users RESTART IDENTITY CASCADE`)
    })

    const user = async (name: string) => {
      const [row] = await db
        .insert(schema.users)
        .values({ email: `${name}@example.com`, name, emailVerified: true })
        .returning()
      if (!row) throw new Error('user insert returned nothing')
      return row.id
    }

    const plant = async (userId: string, name: string) => {
      const [row] = await db
        .insert(schema.plants)
        .values({
          name,
          userId,
          humidityRating: Rating.make(3),
          lightingRating: Rating.make(3),
          petToxicityRating: Rating.make(1),
          wateringRating: Rating.make(3),
        })
        .returning()
      if (!row) throw new Error('plant insert returned nothing')
      return row.id
    }

    it('returns the plants with a counted notification of the topic in the window', async () => {
      const sam = await user('sam')
      const alex = await user('alex')
      const [reminded, failed, otherTopic, old, unreminded, ofAlex] = [
        await plant(sam, 'reminded'),
        await plant(sam, 'failed'),
        await plant(sam, 'other-topic'),
        await plant(sam, 'old'),
        await plant(sam, 'unreminded'),
        await plant(alex, 'of-alex'),
      ]
      const row = (
        plantId: string,
        overrides: Partial<typeof schema.notifications.$inferInsert> = {}
      ) => ({
        type: 'photo_reminder' as const,
        scheduledAt: daysAgo(1),
        createdAt: daysAgo(1),
        userId: sam,
        plantId,
        ...overrides,
      })
      await db
        .insert(schema.notifications)
        .values([
          row(reminded),
          row(reminded, { status: 'sent', sentAt: daysAgo(2) }),
          row(failed, { status: 'failed' }),
          row(otherTopic, { type: 'plant_anniversary' }),
          row(old, { createdAt: daysAgo(40), scheduledAt: daysAgo(40) }),
          row(ofAlex, { userId: alex }),
        ])

      const notified = await Effect.runPromise(
        Effect.gen(function* () {
          const repo = yield* NotificationRepository
          return yield* repo.plantsNotifiedIn({
            userId: sam,
            topics: ['photo_reminder'],
            counting: 'produced',
            from: daysAgo(30),
          })
        }).pipe(Effect.provide(DatabaseLive))
      )

      expect([...notified]).toEqual([reminded])
      expect(notified.has(unreminded)).toBe(false)
    })
  }
)
