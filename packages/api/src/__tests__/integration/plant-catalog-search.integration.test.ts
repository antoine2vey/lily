import {
  PlantCatalogRepository,
  PlantCatalogRepositoryLive,
} from '@lily/api/repositories/plant-catalog.repository'
import { DrizzleLive, PgLive } from '@lily/db'
import * as schema from '@lily/db/schema'
import { Rating } from '@lily/shared'
import { inArray } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import {
  Array,
  Effect,
  Layer,
  Option,
  Order,
  pipe,
  Record,
  String,
} from 'effect'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const RepositoryLive = PlantCatalogRepositoryLive.pipe(
  Layer.provideMerge(DrizzleLive),
  Layer.provideMerge(PgLive)
)

const families = {
  plain: 'Searchwildcardplainaceae',
  percent: 'Searchwildcard 100% sun',
  underscore: 'Searchwildcard_under',
  backslash: 'Searchwildcard\\slash',
} as const

const ratings = {
  humidityRating: Rating.make(50),
  lightingRating: Rating.make(50),
  petToxicityRating: Rating.make(0),
  wateringRating: Rating.make(50),
}

/** The families of this suite's rows that a search returns. */
const familiesFound = (query: string) =>
  Effect.runPromise(
    Effect.flatMap(PlantCatalogRepository, (repo) =>
      repo.search(query, 'en')
    ).pipe(
      Effect.map((rows) =>
        pipe(
          Array.getSomes(
            Array.map(rows, (row) => Option.fromNullishOr(row.family))
          ),
          Array.filter(String.startsWith('Searchwildcard')),
          Array.sort(Order.String)
        )
      ),
      Effect.provide(RepositoryLive)
    )
  )

describe.skipIf(!process.env.DATABASE_URL_TEST)(
  'PlantCatalogRepository.search with LIKE wildcards - Integration',
  () => {
    let pool: pg.Pool
    let db: ReturnType<typeof drizzle<typeof schema>>
    let ids: ReadonlyArray<string> = []

    beforeAll(async () => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL_TEST })
      db = drizzle(pool, { schema })
      const rows = await db
        .insert(schema.plantCatalog)
        .values(
          Array.map(Record.values(families), (family) => ({
            ...ratings,
            family,
            wateringFrequencyDays: 7,
          }))
        )
        .returning({ id: schema.plantCatalog.id })
      ids = Array.map(rows, (row) => row.id)
    })

    afterAll(async () => {
      await db
        .delete(schema.plantCatalog)
        .where(inArray(schema.plantCatalog.id, [...ids]))
      await pool.end()
    })

    it('finds only the names that hold a literal %', async () => {
      expect(await familiesFound('%')).toEqual([families.percent])
    })

    it('finds only the names that hold a literal _', async () => {
      expect(await familiesFound('_')).toEqual([families.underscore])
    })

    it('finds only the names that hold a literal backslash', async () => {
      expect(await familiesFound('\\')).toEqual([families.backslash])
    })

    it('still finds a name by any part of it, in any case', async () => {
      expect(await familiesFound('SEARCHWILDCARD')).toEqual(
        Array.sort(Record.values(families), Order.String)
      )
    })
  }
)
