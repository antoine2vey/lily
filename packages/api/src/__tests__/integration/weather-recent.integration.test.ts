import {
  type IWeatherRepository,
  WeatherRepository,
  WeatherRepositoryLive,
} from '@lily/api/repositories/weather.repository'
import { DrizzleLive } from '@lily/db'
import * as schema from '@lily/db/schema'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { ConfigProvider, Effect, Layer } from 'effect'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const { Pool } = pg

const LAT = 89 - Math.random()
const LNG = 179 - Math.random()

describe.skipIf(!process.env.DATABASE_URL_TEST)(
  'WeatherRepository.findRecentByLocation - Integration',
  () => {
    let pool: pg.Pool
    let db: ReturnType<typeof drizzle>

    const RepoLive = WeatherRepositoryLive.pipe(
      Layer.provide(DrizzleLive),
      Layer.provide(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({
            DATABASE_URL: process.env.DATABASE_URL_TEST,
          })
        )
      )
    )

    const run = <A>(
      f: (repo: IWeatherRepository) => Effect.Effect<A, unknown>
    ) =>
      Effect.runPromise(
        Effect.gen(function* () {
          return yield* f(yield* WeatherRepository)
        }).pipe(Effect.provide(RepoLive))
      )

    const isoDayAgo = (days: number) =>
      new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)

    const seed = (latitude: number, date: string) =>
      db
        .insert(schema.weatherSnapshots)
        .values({ latitude, longitude: LNG, date })

    beforeAll(() => {
      pool = new Pool({ connectionString: process.env.DATABASE_URL_TEST })
      db = drizzle(pool, { schema })
    })

    afterAll(async () => {
      await db
        .delete(schema.weatherSnapshots)
        .where(eq(schema.weatherSnapshots.longitude, LNG))
      await pool.end()
    })

    it('returns the location snapshots from the cutoff day on, newest first', async () => {
      for (const days of [5, 4, 3, 1, 0]) {
        await seed(LAT, isoDayAgo(days))
      }
      await seed(LAT - 1, isoDayAgo(0))

      const rows = await run((repo) => repo.findRecentByLocation(LAT, LNG, 3))

      expect(rows.map((row) => row.date)).toEqual([
        isoDayAgo(0),
        isoDayAgo(1),
        isoDayAgo(3),
      ])
    })
  }
)
