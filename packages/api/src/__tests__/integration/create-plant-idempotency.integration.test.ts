import { delivered } from '@lily/api/__tests__/integration/canopy-layers'
import { waitsForALock } from '@lily/api/__tests__/integration/lock-waits'
import { createMockEventBus } from '@lily/api/__tests__/mocks/event-bus'
import { createMockGCSService } from '@lily/api/__tests__/mocks/gcs.service'
import { createMockLimitChecker } from '@lily/api/__tests__/mocks/limit-checker'
import { createMockMessageQueue } from '@lily/api/__tests__/mocks/message-queue'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { createMockWeatherRepository } from '@lily/api/__tests__/mocks/weather.repository'
import { createMockWeatherCache } from '@lily/api/__tests__/mocks/weather-cache'
import { createMockWeatherProvider } from '@lily/api/__tests__/mocks/weather-provider'
import type { Absence } from '@lily/api/contexts/absence'
import type { Canopy } from '@lily/api/contexts/canopy'
import {
  type Care,
  CareReadsLive,
  type PlantLife,
} from '@lily/api/contexts/care'
import { ReminderStoreLive } from '@lily/api/contexts/reminders'
import type { Outbox } from '@lily/api/kernel/outbox'
import { CanopyRepositoryLive } from '@lily/api/repositories/canopy.repository'
import { CareLogRepositoryLive } from '@lily/api/repositories/care-log.repository'
import { CareScheduleRepositoryLive } from '@lily/api/repositories/care-schedule.repository'
import { DelegationRepositoryLive } from '@lily/api/repositories/delegation.repository'
import { DeviceTokenRepositoryLive } from '@lily/api/repositories/device-token.repository'
import { NotificationRepositoryLive } from '@lily/api/repositories/notification.repository'
import { NotificationDeliveryLive } from '@lily/api/repositories/notification-delivery.repository'
import { PlantRepositoryLive } from '@lily/api/repositories/plant.repository'
import {
  PlantCreateKeyRepository,
  PlantCreateKeyRepositoryLive,
} from '@lily/api/repositories/plant-create-key.repository'
import { RefreshTokenRepositoryLive } from '@lily/api/repositories/refresh-token.repository'
import { RoomRepositoryLive } from '@lily/api/repositories/room.repository'
import { StoredRefRepositoryLive } from '@lily/api/repositories/stored-ref.repository'
import { UserRepositoryLive } from '@lily/api/repositories/user.repository'
import {
  type CreateClaim,
  createPlant,
} from '@lily/api/services/plants/endpoints/create-plant'
import { DrizzleLive, PgLive } from '@lily/db'
import * as schema from '@lily/db/schema'
import { Rating, ZoneName } from '@lily/shared'
import { IdempotencyKeyReusedError } from '@lily/shared/errors/plant'
import { IdempotencyKey } from '@lily/shared/plant'
import { failureOf } from '@lily/shared/testing'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Deferred, Effect, Exit, Layer, Option, References } from 'effect'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const { Pool } = pg

const ReposLive = Layer.mergeAll(
  CareReadsLive,
  CanopyRepositoryLive,
  CareLogRepositoryLive,
  CareScheduleRepositoryLive,
  DelegationRepositoryLive,
  DeviceTokenRepositoryLive,
  NotificationRepositoryLive,
  NotificationDeliveryLive,
  ReminderStoreLive,
  PlantRepositoryLive,
  PlantCreateKeyRepositoryLive,
  StoredRefRepositoryLive,
  RefreshTokenRepositoryLive,
  RoomRepositoryLive,
  UserRepositoryLive
).pipe(Layer.provideMerge(DrizzleLive), Layer.provideMerge(PgLive))

const appAs = (userId: string) =>
  Layer.mergeAll(
    createMockGCSService(),
    createMockCurrentUser({ id: userId }),
    createMockEventBus(),
    createMockLimitChecker(),
    createMockMessageQueue(),
    createMockWeatherProvider(),
    createMockWeatherCache(),
    createMockWeatherRepository()
  ).pipe(Layer.provideMerge(ReposLive))

type App =
  | Layer.Success<ReturnType<typeof appAs>>
  | Outbox
  | Care
  | PlantLife
  | Canopy
  | Absence

const fern = {
  name: 'Fern',
  wateringFrequencyDays: 7,
  luxNeeded: 2000,
  humidityRating: Rating.make(3),
  petToxicityRating: Rating.make(1),
}

const claimOf = (
  key: string,
  requestHash: string
): Option.Option<CreateClaim> =>
  Option.some({ key: IdempotencyKey.make(key), requestHash })

describe.skipIf(!process.env.DATABASE_URL_TEST)(
  'Create plant idempotency - Integration',
  () => {
    let pool: pg.Pool
    let db: ReturnType<typeof drizzle<typeof schema>>
    let alex: string
    let canopyId: string

    const as = <A, E>(userId: string, effect: Effect.Effect<A, E, App>) =>
      Effect.runPromiseExit(
        effect.pipe(
          delivered,
          Effect.provide(appAs(userId)),
          Effect.provideService(References.MinimumLogLevel, 'None')
        )
      )

    const plantIdOf = <E>(exit: Exit.Exit<{ plant: { id: string } }, E>) =>
      Exit.isSuccess(exit) ? exit.value.plant.id : exit

    const plantRows = () =>
      db.select({ id: schema.plants.id }).from(schema.plants)

    const keyRows = () =>
      db
        .select({
          key: schema.plantCreateKeys.key,
          plantId: schema.plantCreateKeys.plantId,
        })
        .from(schema.plantCreateKeys)

    const pausedAfterClaim = <A, E>(
      create: Effect.Effect<A, E, App>,
      reached: Deferred.Deferred<void>,
      release: Deferred.Deferred<void>
    ) =>
      Effect.flatMap(PlantCreateKeyRepository, (keys) =>
        create.pipe(
          Effect.provideService(
            PlantCreateKeyRepository,
            PlantCreateKeyRepository.of({
              ...keys,
              claim: (row) =>
                keys.claim(row).pipe(
                  Effect.tap(() => Deferred.succeed(reached, undefined)),
                  Effect.tap(() => Deferred.await(release))
                ),
            })
          )
        )
      )

    const raceUnderOneKey = async (
      first: typeof fern & { owner?: 'me' | 'canopy' },
      second: typeof fern & { owner?: 'me' | 'canopy' },
      secondClaim: Option.Option<CreateClaim>
    ) => {
      const reached = Deferred.makeUnsafe<void>()
      const release = Deferred.makeUnsafe<void>()
      const firstCreate = as(
        alex,
        pausedAfterClaim(
          createPlant(first, claimOf('key-race', 'hash-first')),
          reached,
          release
        )
      )
      await Effect.runPromise(Deferred.await(reached))
      const secondCreate = as(alex, createPlant(second, secondClaim))
      const secondWaited = await waitsForALock(pool, secondCreate)
      Deferred.doneUnsafe(release, Exit.void)
      return {
        first: await firstCreate,
        second: await secondCreate,
        secondWaited,
      }
    }

    beforeAll(async () => {
      pool = new Pool({ connectionString: process.env.DATABASE_URL_TEST })
      db = drizzle(pool, { schema })
    })

    beforeEach(async () => {
      for (const table of [
        'outbox',
        'notifications',
        'plant_create_keys',
        'plant_care_schedules',
        'plants',
        'canopy_members',
        'canopies',
        'users',
      ]) {
        await db.execute(
          sql.raw(`TRUNCATE TABLE ${table} RESTART IDENTITY CASCADE`)
        )
      }
      const [user] = await db
        .insert(schema.users)
        .values({
          email: `alex-${Date.now()}@example.com`,
          name: 'Alex',
          emailVerified: true,
          role: 'user',
          status: 'active',
          timezone: ZoneName.make('UTC'),
        })
        .returning()
      if (!user) throw new Error('user insert returned nothing')
      alex = user.id
      const [canopy] = await db
        .insert(schema.canopies)
        .values({ name: 'Flat', timezone: ZoneName.make('UTC') })
        .returning()
      if (!canopy) throw new Error('canopy insert returned nothing')
      canopyId = canopy.id
      await db
        .insert(schema.canopyMembers)
        .values({ canopyId, userId: alex, role: 'owner' })
    })

    afterAll(async () => {
      await pool.end()
    })

    it.each([
      ['a personal plant', 'me'],
      ['a Canopy plant', 'canopy'],
    ] as const)(
      'answers two concurrent creates of %s under one key with one plant',
      async (_case, owner) => {
        const request = { ...fern, owner }
        const raced = await raceUnderOneKey(
          request,
          request,
          claimOf('key-race', 'hash-first')
        )

        const [plant] = await plantRows()
        expect({
          secondWaited: raced.secondWaited,
          answered: [plantIdOf(raced.first), plantIdOf(raced.second)],
          tags: [raced.first, raced.second].map((exit) =>
            Exit.isSuccess(exit) ? exit.value._tag : 'failed'
          ),
          plants: await plantRows(),
          keys: await keyRows(),
        }).toEqual({
          secondWaited: true,
          answered: [plant?.id, plant?.id],
          tags: ['Created', 'Resumed'],
          plants: [{ id: plant?.id }],
          keys: [{ key: 'key-race', plantId: plant?.id }],
        })
      }
    )

    it('refuses one key sent at once for a personal and a Canopy plant, and keeps one plant', async () => {
      const raced = await raceUnderOneKey(
        { ...fern, owner: 'me' },
        { ...fern, owner: 'canopy' },
        claimOf('key-race', 'hash-second')
      )

      const [plant] = await plantRows()
      expect({
        secondWaited: raced.secondWaited,
        first: plantIdOf(raced.first),
        second: failureOf(raced.second),
        plants: await plantRows(),
        keys: await keyRows(),
      }).toEqual({
        secondWaited: true,
        first: plant?.id,
        second: new IdempotencyKeyReusedError(),
        plants: [{ id: plant?.id }],
        keys: [{ key: 'key-race', plantId: plant?.id }],
      })
    })

    it('frees a key older than 24 hours, so the key adds a new plant', async () => {
      const first = await as(alex, createPlant(fern, claimOf('key-old', 'h')))
      await db
        .update(schema.plantCreateKeys)
        .set({ createdAt: sql`now() - interval '25 hours'` })
        .where(eq(schema.plantCreateKeys.key, 'key-old'))

      const again = await as(alex, createPlant(fern, claimOf('key-old', 'h')))

      expect({
        tag: Exit.isSuccess(again) ? again.value._tag : again,
        newPlant: plantIdOf(again) !== plantIdOf(first),
        plants: (await plantRows()).length,
        keys: await keyRows(),
      }).toEqual({
        tag: 'Created',
        newPlant: true,
        plants: 2,
        keys: [{ key: 'key-old', plantId: plantIdOf(again) }],
      })
    })

    it('replays a settled key without its photo and award', async () => {
      const first = await as(
        alex,
        Effect.tap(createPlant(fern, claimOf('key-settled', 'h')), () =>
          Effect.flatMap(PlantCreateKeyRepository, (keys) =>
            keys.settle(alex, IdempotencyKey.make('key-settled'))
          )
        )
      )

      const again = await as(
        alex,
        createPlant(fern, claimOf('key-settled', 'h'))
      )

      expect({
        tags: [first, again].map((exit) =>
          Exit.isSuccess(exit) ? exit.value._tag : 'failed'
        ),
        samePlant: plantIdOf(again) === plantIdOf(first),
        plants: (await plantRows()).length,
      }).toEqual({ tags: ['Created', 'Replayed'], samePlant: true, plants: 1 })
    })

    it('creates a new plant when the keyed plant moved where the caller has no role', async () => {
      const first = await as(alex, createPlant(fern, claimOf('key-moved', 'h')))
      const movedId = plantIdOf(first)
      if (typeof movedId !== 'string') throw new Error('create failed')
      const [elsewhere] = await db
        .insert(schema.canopies)
        .values({ name: 'Elsewhere', timezone: ZoneName.make('UTC') })
        .returning()
      await db
        .update(schema.plants)
        .set({ userId: null, canopyId: elsewhere?.id })
        .where(eq(schema.plants.id, movedId))

      const again = await as(alex, createPlant(fern, claimOf('key-moved', 'h')))

      expect({
        tag: Exit.isSuccess(again) ? again.value._tag : again,
        newPlant: plantIdOf(again) !== movedId,
        plants: (await plantRows()).length,
        keys: await keyRows(),
      }).toEqual({
        tag: 'Created',
        newPlant: true,
        plants: 2,
        keys: [{ key: 'key-moved', plantId: plantIdOf(again) }],
      })
    })

    it('creates a new plant when the keyed plant died, and moves the key to it', async () => {
      const first = await as(alex, createPlant(fern, claimOf('key-dead', 'h')))
      const deadId = plantIdOf(first)
      if (typeof deadId !== 'string') throw new Error('create failed')
      await db
        .update(schema.plants)
        .set({ diedAt: new Date(), deathCause: 'overwatering' })
        .where(eq(schema.plants.id, deadId))

      const again = await as(alex, createPlant(fern, claimOf('key-dead', 'h')))
      const retry = await as(alex, createPlant(fern, claimOf('key-dead', 'h')))

      expect({
        tags: [again, retry].map((exit) =>
          Exit.isSuccess(exit) ? exit.value._tag : exit
        ),
        newPlant: plantIdOf(again) !== deadId,
        retryPlant: plantIdOf(retry) === plantIdOf(again),
        plants: (await plantRows()).length,
        keys: await keyRows(),
      }).toEqual({
        tags: ['Created', 'Resumed'],
        newPlant: true,
        retryPlant: true,
        plants: 2,
        keys: [{ key: 'key-dead', plantId: plantIdOf(again) }],
      })
    })

    it('deletes the key row with its plant', async () => {
      const created = await as(
        alex,
        createPlant(fern, claimOf('key-gone', 'h'))
      )
      const plantId = plantIdOf(created)
      if (typeof plantId !== 'string') throw new Error('create failed')
      const before = await keyRows()

      await db.delete(schema.plants).where(eq(schema.plants.id, plantId))

      expect({ before, after: await keyRows() }).toEqual({
        before: [{ key: 'key-gone', plantId }],
        after: [],
      })
    })
  }
)
