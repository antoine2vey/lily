import { Transaction, transactQuietly } from '@lily/api/kernel/transact'
import { PgLive } from '@lily/db'
import { defectOf, failureOf } from '@lily/shared/testing'
import { Effect, type Exit, ManagedRuntime, References } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { SqlError } from 'effect/sql/SqlError'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const { Pool } = pg

describe.skipIf(!process.env.DATABASE_URL_TEST)(
  'A transaction Postgres ends to break a deadlock - Integration',
  () => {
    let pool: pg.Pool
    let runtime: ManagedRuntime.ManagedRuntime<SqlClient.SqlClient, unknown>
    let email: string
    let log: string[]

    beforeAll(() => {
      pool = new Pool({ connectionString: process.env.DATABASE_URL_TEST })
      runtime = ManagedRuntime.make(PgLive)
    })

    beforeEach(() => {
      email = `deadlock-retry-${crypto.randomUUID()}@example.com`
      log = []
    })

    afterAll(async () => {
      await pool.query(`DELETE FROM users WHERE email LIKE 'deadlock-retry-%'`)
      await runtime.dispose()
      await pool.end()
    })

    const rowsSeenByAnotherSession = async () => {
      const { rowCount } = await pool.query(
        'SELECT 1 FROM users WHERE email = $1',
        [email]
      )
      return rowCount
    }

    const noted = (event: string) =>
      Effect.sync(() => {
        log.push(event)
      })

    const writeTheRow = Effect.flatMap(
      SqlClient.SqlClient,
      (sql) =>
        sql`INSERT INTO users (email, email_verified) VALUES (${email}, true)`
    )

    const endedByPostgres = Effect.flatMap(
      SqlClient.SqlClient,
      (sql) =>
        sql`DO $$ BEGIN RAISE EXCEPTION 'deadlock detected' USING ERRCODE = '40P01'; END $$`
    )

    /** A body that writes the row and is the victim of its first `deadlocks` runs. */
    const aBodyDeadlocking = (name: string, deadlocks: number) =>
      Effect.gen(function* () {
        const transaction = yield* Transaction
        yield* noted(`${name} ran`)
        yield* writeTheRow
        yield* transaction.afterCommit(noted(`${name} committed`))
        const runs = log.filter((event) => event === `${name} ran`).length
        if (runs <= deadlocks) yield* endedByPostgres
      })

    const rowsOfEveryRun = async () => {
      const { rowCount } = await pool.query(
        'SELECT 1 FROM users WHERE email LIKE $1',
        [`${email}%`]
      )
      return rowCount
    }

    /** A body that commits, and writes a row of its own on each of its runs. */
    const aBodyThatCommits = <R>(
      afterItsCommit: Effect.Effect<void, never, R>
    ) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const transaction = yield* Transaction
        yield* noted('body ran')
        const run = log.filter((event) => event === 'body ran').length
        yield* sql`INSERT INTO users (email, email_verified) VALUES (${`${email}.run-${run}`}, true)`
        yield* transaction.afterCommit(afterItsCommit)
      })

    const ending = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
      runtime.runPromiseExit(
        Effect.provideService(effect, References.MinimumLogLevel, 'None')
      )

    const reasonOf = (exit: Exit.Exit<unknown, unknown>) => {
      const failure = failureOf(exit)
      return failure instanceof SqlError ? failure.reason._tag : failure
    }

    it('runs a body that deadlocked twice a third time, and keeps what that run wrote and registered', async () => {
      const exit = await ending(transactQuietly(aBodyDeadlocking('body', 2)))

      expect({
        ending: exit._tag,
        log,
        rows: await rowsSeenByAnotherSession(),
      }).toEqual({
        ending: 'Success',
        log: ['body ran', 'body ran', 'body ran', 'body committed'],
        rows: 1,
      })
    })

    it('fails with the deadlock once the body has deadlocked three times', async () => {
      const exit = await ending(transactQuietly(aBodyDeadlocking('body', 3)))

      expect({
        reason: reasonOf(exit),
        log,
        rows: await rowsSeenByAnotherSession(),
      }).toEqual({
        reason: 'DeadlockError',
        log: ['body ran', 'body ran', 'body ran'],
        rows: 0,
      })
    })

    it('runs the outermost body again when a transaction nested in it deadlocks', async () => {
      const exit = await ending(
        transactQuietly(
          Effect.andThen(
            noted('outer ran'),
            transactQuietly(aBodyDeadlocking('nested', 1))
          )
        )
      )

      expect({
        ending: exit._tag,
        log,
        rows: await rowsSeenByAnotherSession(),
      }).toEqual({
        ending: 'Success',
        log: [
          'outer ran',
          'nested ran',
          'outer ran',
          'nested ran',
          'nested committed',
        ],
        rows: 1,
      })
    })

    it('runs the outermost body again when a transaction nested in it dies of the deadlock, as a context command does', async () => {
      const exit = await ending(
        transactQuietly(
          Effect.andThen(
            noted('outer ran'),
            transactQuietly(aBodyDeadlocking('nested', 1)).pipe(
              Effect.catchTag('SqlError', Effect.die)
            )
          )
        )
      )

      expect({
        ending: exit._tag,
        log,
        rows: await rowsSeenByAnotherSession(),
      }).toEqual({
        ending: 'Success',
        log: [
          'outer ran',
          'nested ran',
          'outer ran',
          'nested ran',
          'nested committed',
        ],
        rows: 1,
      })
    })

    it('dies of the deadlock once a body that dies of it has run three times', async () => {
      const exit = await ending(
        transactQuietly(
          aBodyDeadlocking('body', 3).pipe(
            Effect.catchTag('SqlError', Effect.die)
          )
        )
      )
      const defect = defectOf(exit)

      expect({
        reason: defect instanceof SqlError ? defect.reason._tag : defect,
        log,
      }).toEqual({
        reason: 'DeadlockError',
        log: ['body ran', 'body ran', 'body ran'],
      })
    })

    it('does not run again a body that dies of something else', async () => {
      const exit = await ending(
        transactQuietly(
          Effect.andThen(aBodyDeadlocking('body', 0), Effect.die('a defect'))
        )
      )

      expect({ defect: defectOf(exit), log }).toEqual({
        defect: 'a defect',
        log: ['body ran'],
      })
    })

    it('does not run a committed body again when an effect registered for after its commit dies of a deadlock', async () => {
      const exit = await ending(
        transactQuietly(
          aBodyThatCommits(
            Effect.andThen(noted('effect ran'), Effect.orDie(endedByPostgres))
          )
        )
      )
      const defect = defectOf(exit)

      expect({
        reason: defect instanceof SqlError ? defect.reason._tag : defect,
        log,
        rows: await rowsOfEveryRun(),
      }).toEqual({
        reason: 'DeadlockError',
        log: ['body ran', 'effect ran'],
        rows: 1,
      })
    })

    it('does not run a committed body again when a transaction opened after its commit has deadlocked three times', async () => {
      const exit = await ending(
        transactQuietly(
          aBodyThatCommits(
            Effect.orDie(transactQuietly(aBodyDeadlocking('effect', Infinity)))
          )
        )
      )
      const defect = defectOf(exit)

      expect({
        reason: defect instanceof SqlError ? defect.reason._tag : defect,
        log,
        rows: await rowsOfEveryRun(),
      }).toEqual({
        reason: 'DeadlockError',
        log: ['body ran', 'effect ran', 'effect ran', 'effect ran'],
        rows: 1,
      })
    })

    it('leaves a deadlock to the caller who opened a transaction on the client around it', async () => {
      const exit = await ending(
        Effect.flatMap(SqlClient.SqlClient, (sql) =>
          sql.withTransaction(transactQuietly(aBodyDeadlocking('body', 1)))
        )
      )

      expect({ reason: reasonOf(exit), log }).toEqual({
        reason: 'DeadlockError',
        log: ['body ran'],
      })
    })

    it('does not run again a body that failed on a row that already exists', async () => {
      const exit = await ending(
        transactQuietly(
          Effect.andThen(aBodyDeadlocking('body', 0), writeTheRow)
        )
      )

      expect({ reason: reasonOf(exit), log }).toEqual({
        reason: 'UniqueViolation',
        log: ['body ran'],
      })
    })
  }
)
