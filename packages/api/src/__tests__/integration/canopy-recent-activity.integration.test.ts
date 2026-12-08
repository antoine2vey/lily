import { leave, settled } from '@lily/api/__tests__/integration/canopy-layers'
import { createMockEventBus } from '@lily/api/__tests__/mocks/event-bus'
import { createMockLimitChecker } from '@lily/api/__tests__/mocks/limit-checker'
import { createMockMessageQueue } from '@lily/api/__tests__/mocks/message-queue'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { createMockWeatherRepository } from '@lily/api/__tests__/mocks/weather.repository'
import { createMockWeatherCache } from '@lily/api/__tests__/mocks/weather-cache'
import { createMockWeatherProvider } from '@lily/api/__tests__/mocks/weather-provider'
import type { Canopy } from '@lily/api/contexts/canopy'
import { CareReadsLive } from '@lily/api/contexts/care'
import { ReminderStoreLive } from '@lily/api/contexts/reminders'
import type { Outbox } from '@lily/api/kernel/outbox'
import { CanopyRepositoryLive } from '@lily/api/repositories/canopy.repository'
import {
  CareLogRepository,
  CareLogRepositoryLive,
} from '@lily/api/repositories/care-log.repository'
import { CareScheduleRepositoryLive } from '@lily/api/repositories/care-schedule.repository'
import { DelegationRepositoryLive } from '@lily/api/repositories/delegation.repository'
import { NotificationRepositoryLive } from '@lily/api/repositories/notification.repository'
import { NotificationDeliveryLive } from '@lily/api/repositories/notification-delivery.repository'
import { PlantRepositoryLive } from '@lily/api/repositories/plant.repository'
import { UserRepositoryLive } from '@lily/api/repositories/user.repository'
import { removeCanopyMember } from '@lily/api/services/canopy/endpoints/remove-canopy-member'
import { unsharePlant } from '@lily/api/services/plants/endpoints/unshare-plant'
import { withPlantPermit } from '@lily/api/services/plants/helpers/with-plant-access'
import { DrizzleLive, PgLive } from '@lily/db'
import * as schema from '@lily/db/schema'
import { Rating } from '@lily/shared'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Array, Effect, Layer } from 'effect'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const { Pool } = pg

const ReposLive = Layer.mergeAll(
  CanopyRepositoryLive,
  CareLogRepositoryLive,
  CareScheduleRepositoryLive,
  CareReadsLive,
  DelegationRepositoryLive,
  NotificationRepositoryLive,
  NotificationDeliveryLive,
  ReminderStoreLive,
  PlantRepositoryLive,
  UserRepositoryLive,
  createMockMessageQueue(),
  createMockEventBus(),
  createMockWeatherProvider(),
  createMockWeatherCache(),
  createMockWeatherRepository(),
  createMockLimitChecker()
).pipe(Layer.provideMerge(DrizzleLive), Layer.provideMerge(PgLive))

const as = (userId: string) =>
  Layer.mergeAll(ReposLive, createMockCurrentUser({ id: userId }))

const run = <A, E>(
  userId: string,
  effect: Effect.Effect<
    A,
    E,
    Layer.Success<ReturnType<typeof as>> | Outbox | Canopy
  >
) => Effect.runPromise(Effect.provide(settled(effect), as(userId)))

const recentLogIds = (userId: string) =>
  run(
    userId,
    Effect.flatMap(CareLogRepository, (repo) =>
      repo.findRecentByUserId({ userId })
    ).pipe(Effect.map(({ items }) => Array.map(items, (item) => item.id)))
  )

const plantValues = {
  humidityRating: Rating.make(3),
  lightingRating: Rating.make(3),
  petToxicityRating: Rating.make(1),
  wateringRating: Rating.make(3),
}

describe.skipIf(!process.env.DATABASE_URL_TEST)(
  'Recent care activity on Canopy plants - Integration',
  () => {
    let pool: pg.Pool
    let db: ReturnType<typeof drizzle<typeof schema>>
    let aliceId: string
    let benId: string
    let outsiderId: string
    let sharedLogId: string
    let ownLogId: string
    let sharedFernId: string

    beforeAll(async () => {
      pool = new Pool({ connectionString: process.env.DATABASE_URL_TEST })
      db = drizzle(pool, { schema })
    })

    afterAll(async () => {
      await pool.end()
    })

    beforeEach(async () => {
      await db.execute(sql`TRUNCATE TABLE plants RESTART IDENTITY CASCADE`)
      await db.execute(sql`TRUNCATE TABLE canopies RESTART IDENTITY CASCADE`)
      await db.execute(sql`TRUNCATE TABLE users RESTART IDENTITY CASCADE`)

      const [alice, ben, outsider] = await db
        .insert(schema.users)
        .values([
          {
            email: 'recent-alice@example.com',
            name: 'Alice',
            emailVerified: true,
          },
          { email: 'recent-ben@example.com', name: 'Ben', emailVerified: true },
          {
            email: 'recent-outsider@example.com',
            name: 'Outsider',
            emailVerified: true,
          },
        ])
        .returning()
      if (!alice || !ben || !outsider) throw new Error('user insert failed')
      aliceId = alice.id
      benId = ben.id
      outsiderId = outsider.id

      const [canopy] = await db
        .insert(schema.canopies)
        .values({ name: 'Home' })
        .returning()
      if (!canopy) throw new Error('canopy insert failed')
      await db.insert(schema.canopyMembers).values([
        { canopyId: canopy.id, userId: benId, role: 'owner' },
        { canopyId: canopy.id, userId: aliceId, role: 'member' },
      ])

      const [sharedFern, alicesPalm] = await db
        .insert(schema.plants)
        .values([
          {
            ...plantValues,
            name: 'Fern',
            canopyId: canopy.id,
            createdByUserId: benId,
          },
          { ...plantValues, name: 'Palm', userId: aliceId },
        ])
        .returning()
      if (!sharedFern || !alicesPalm) throw new Error('plant insert failed')
      sharedFernId = sharedFern.id

      const [sharedLog, ownLog] = await db
        .insert(schema.careLogs)
        .values([
          {
            type: 'watering',
            plantId: sharedFern.id,
            performedByUserId: benId,
            date: new Date('2026-12-07T08:00:00Z'),
            careDay: '2026-12-07',
          },
          {
            type: 'misting',
            plantId: alicesPalm.id,
            performedByUserId: aliceId,
            date: new Date('2026-12-06T08:00:00Z'),
            careDay: '2026-12-06',
          },
        ])
        .returning()
      if (!sharedLog || !ownLog) throw new Error('care log insert failed')
      sharedLogId = sharedLog.id
      ownLogId = ownLog.id
    })

    it('lists care another member logged on a Canopy plant, newest first', async () => {
      expect(await recentLogIds(aliceId)).toEqual([sharedLogId, ownLogId])
    })

    it('leaves Canopy care out for a user outside the Canopy', async () => {
      expect(await recentLogIds(outsiderId)).toEqual([])
    })

    it('stops listing Canopy care once the user leaves the Canopy', async () => {
      expect(await run(aliceId, leave(aliceId))).toBe('left')

      expect(await recentLogIds(aliceId)).toEqual([ownLogId])
      expect(await recentLogIds(benId)).toEqual([sharedLogId])
    })

    it('stops listing Canopy care once the owner removes the user', async () => {
      await run(benId, removeCanopyMember(aliceId))

      expect(await recentLogIds(aliceId)).toEqual([ownLogId])
      expect(await recentLogIds(benId)).toEqual([sharedLogId])
    })

    it('stops listing care on a plant its creator takes out of the Canopy', async () => {
      await run(
        benId,
        withPlantPermit(sharedFernId, 'unshare').pipe(
          Effect.flatMap((permit) => unsharePlant(permit, {}))
        )
      )

      expect(await recentLogIds(aliceId)).toEqual([ownLogId])
      expect(await recentLogIds(benId)).toEqual([sharedLogId])
    })
  }
)
