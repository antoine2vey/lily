import { randomUUID } from 'node:crypto'
import { deadlocks } from '@lily/api/__tests__/integration/lock-waits'
import {
  createDatabase,
  dropDatabase,
} from '@lily/api/__tests__/integration/throwaway-database'
import { Array, Option, String } from 'effect'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const POLLS = 200
const POLL_EVERY_MS = 25

describe.skipIf(!process.env.DATABASE_URL_TEST)(
  'Throwaway databases - Integration',
  () => {
    const adminUrl = Option.getOrElse(
      Option.fromNullishOr(process.env.DATABASE_URL_TEST),
      () => ''
    )
    let shared: pg.Pool
    let elsewhere: pg.Client

    const waitsForALock = async (statement: string) => {
      for (const _ of Array.range(1, POLLS)) {
        const { rowCount } = await shared.query(
          `SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query = $1`,
          [statement]
        )
        if (rowCount === 1) return true
        await new Promise((resolve) => setTimeout(resolve, POLL_EVERY_MS))
      }
      return false
    }

    const exists = async (databaseName: string) => {
      const { rowCount } = await shared.query(
        'SELECT 1 FROM pg_database WHERE datname = $1',
        [databaseName]
      )
      return rowCount === 1
    }

    beforeAll(async () => {
      shared = new pg.Pool({ connectionString: adminUrl })
      // A session on the shared database would itself fail the idle wait, and
      // one on the throwaway database would be ended by the forced drop.
      const url = new URL(adminUrl)
      url.pathname = '/postgres'
      elsewhere = new pg.Client({ connectionString: url.toString() })
      await elsewhere.connect()
    })

    afterAll(async () => {
      await elsewhere.end()
      await shared.end()
    })

    it('a drop that has to wait leaves every session of the shared test database idle, then drops the database', async () => {
      const databaseName = `lily_throwaway_${String.replaceAll('-', '')(randomUUID())}`
      await createDatabase(adminUrl, databaseName)
      await elsewhere.query(
        `BEGIN; COMMENT ON DATABASE "${databaseName}" IS 'held'`
      )
      const dropped = dropDatabase(adminUrl, databaseName)

      const waited = await waitsForALock(
        `DROP DATABASE "${databaseName}" WITH (FORCE)`
      )
      const counted = await deadlocks(shared).then(
        () => 'every session idle',
        (error: Error) => error.message
      )
      await elsewhere.query('ROLLBACK')
      await dropped

      expect({ waited, counted, left: await exists(databaseName) }).toEqual({
        waited: true,
        counted: 'every session idle',
        left: false,
      })
    })
  }
)
