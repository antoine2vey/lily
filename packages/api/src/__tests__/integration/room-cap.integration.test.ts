import { createInMemoryCanopy } from '@lily/api/__tests__/mocks/canopy'
import { MockOutboxLive } from '@lily/api/__tests__/mocks/outbox'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { CanopyRepositoryLive } from '@lily/api/repositories/canopy.repository'
import { RoomRepositoryLive } from '@lily/api/repositories/room.repository'
import { createRoom } from '@lily/api/services/rooms/endpoints/create-room'
import { DrizzleLive, PgLive } from '@lily/db'
import * as schema from '@lily/db/schema'
import { ROOMS_PER_OWNER_MAX, RoomCreateRequest } from '@lily/shared'
import { failureOf } from '@lily/shared/testing'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Array, Effect, Exit, Layer, Schema } from 'effect'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const { Pool } = pg

const ReposLive = Layer.mergeAll(RoomRepositoryLive, CanopyRepositoryLive).pipe(
  Layer.provideMerge(DrizzleLive),
  Layer.provideMerge(PgLive)
)

const create = (userId: string, body: unknown) =>
  Effect.runPromiseExit(
    Schema.decodeUnknownEffect(RoomCreateRequest)(body).pipe(
      Effect.flatMap(createRoom),
      Effect.provide(
        Layer.mergeAll(
          ReposLive,
          createMockCurrentUser({ id: userId }),
          createInMemoryCanopy().layer,
          MockOutboxLive
        )
      )
    )
  )

describe.skipIf(!process.env.DATABASE_URL_TEST)(
  'the room cap on Postgres - Integration',
  () => {
    let pool: pg.Pool
    let db: ReturnType<typeof drizzle<typeof schema>>
    let userId: string

    const roomsOfUser = async () =>
      db.select().from(schema.rooms).where(eq(schema.rooms.userId, userId))

    beforeAll(() => {
      pool = new Pool({ connectionString: process.env.DATABASE_URL_TEST })
      db = drizzle(pool, { schema })
    })

    beforeEach(async () => {
      await db.execute(sql`TRUNCATE TABLE users RESTART IDENTITY CASCADE`)
      const [user] = await db
        .insert(schema.users)
        .values({
          email: `rooms-${Date.now()}@example.com`,
          emailVerified: true,
        })
        .returning()
      if (!user) throw new Error('user insert returned nothing')
      userId = user.id
    })

    afterAll(async () => {
      await db.execute(sql`TRUNCATE TABLE users RESTART IDENTITY CASCADE`)
      await pool.end()
    })

    it('lets one of ten concurrent creates at one room under the cap through', async () => {
      await db.insert(schema.rooms).values(
        Array.makeBy(ROOMS_PER_OWNER_MAX - 1, (order) => ({
          name: `Room ${order}`,
          userId,
          order,
        }))
      )

      const exits = await Promise.all(
        Array.makeBy(10, (racer) => create(userId, { name: `Racer ${racer}` }))
      )

      expect(Array.filter(exits, Exit.isSuccess)).toHaveLength(1)
      expect(await roomsOfUser()).toHaveLength(ROOMS_PER_OWNER_MAX)
    })

    it('stores a luminosity the database rounds, and refuses one past its integer column', async () => {
      expect(
        Exit.isSuccess(await create(userId, { name: 'Den', luminosity: 1.5 }))
      ).toBe(true)
      const tooBright = await create(userId, {
        name: 'Attic',
        luminosity: 1e12,
      })
      expect(failureOf(tooBright)).toMatchObject({ _tag: 'SchemaError' })
      expect(
        Array.map(await roomsOfUser(), ({ name, luminosity }) => ({
          name,
          luminosity,
        }))
      ).toEqual([{ name: 'Den', luminosity: 2 }])
    })
  }
)
