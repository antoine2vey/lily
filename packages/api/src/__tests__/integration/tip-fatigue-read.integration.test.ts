import {
  EngagementRepository,
  EngagementRepositoryLive,
} from '@lily/api/repositories/engagement.repository'
import * as PgDrizzle from '@lily/db/effect-drizzle'
import { drizzle } from 'drizzle-orm/pg-proxy'
import { Array, DateTime, Effect, Layer, Option, pipe } from 'effect'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

interface PlanNode {
  readonly 'Relation Name'?: string
  readonly 'Actual Rows': number
  readonly 'Actual Loops': number
  readonly 'Rows Removed by Filter'?: number
  readonly 'Rows Removed by Index Recheck'?: number
  readonly Plans?: ReadonlyArray<PlanNode>
}

interface Statement {
  readonly sql: string
  readonly params: ReadonlyArray<unknown>
}

const nodesOf = (node: PlanNode): ReadonlyArray<PlanNode> => [
  node,
  ...Array.flatMap(
    Option.getOrElse(Option.fromNullishOr(node.Plans), () => []),
    nodesOf
  ),
]

const orZero = (n: number | undefined) =>
  Option.getOrElse(Option.fromNullishOr(n), () => 0)

const notificationRowsVisited = (plan: PlanNode) =>
  Array.reduce(
    Array.filter(nodesOf(plan), (n) => n['Relation Name'] === 'notifications'),
    0,
    (total, n) =>
      total +
      (n['Actual Rows'] +
        orZero(n['Rows Removed by Filter']) +
        orZero(n['Rows Removed by Index Recheck'])) *
        n['Actual Loops']
  )

const tipFatigueReadStatement = (window: {
  readonly tipsSince: Date
  readonly careRemindersSince: Date
}) => {
  const statements: Statement[] = []
  const capturing = drizzle(async (sql, params) => {
    statements.push({ sql, params })
    return { rows: [] }
  })
  return Effect.gen(function* () {
    const engagement = yield* EngagementRepository
    yield* engagement.getTipFatigueNotifications(window)
    return yield* Array.match(statements, {
      onEmpty: () => Effect.die('the read ran no statement'),
      onNonEmpty: (all) => Effect.succeed(Array.headNonEmpty(all)),
    })
  }).pipe(
    Effect.provide(
      EngagementRepositoryLive.pipe(
        Layer.provide(Layer.succeed(PgDrizzle.PgDrizzle, capturing))
      )
    ),
    Effect.runPromise
  )
}

// A year of notifications for 1,000 users: a fifth are daily tips, about two
// thirds care reminders. The hourly read wants the last three days of tips
// and the last twelve hours of care reminders, under 1% of the table.
const SEED = `
  SELECT setseed(0.427);
  INSERT INTO users (email, email_verified)
  SELECT 'tip-fatigue-' || g || '@example.test', true
  FROM generate_series(1, 1000) g;
  WITH seeded AS (SELECT array_agg(id) AS ids FROM users WHERE email LIKE 'tip-fatigue-%'),
  drawn AS (
    SELECT g, random() AS topic, random() AS outcome,
      now() - random() * interval '365 days' AS created
    FROM generate_series(1, 30000) g
  )
  INSERT INTO notifications (type, status, scheduled_at, created_at, user_id)
  SELECT
    (CASE
      WHEN topic < 0.40 THEN 'watering_reminder'
      WHEN topic < 0.50 THEN 'fertilization_reminder'
      WHEN topic < 0.57 THEN 'misting_reminder'
      WHEN topic < 0.60 THEN 'repotting_reminder'
      WHEN topic < 0.65 THEN 'overdue_reminder'
      WHEN topic < 0.85 THEN 'daily_tip'
      WHEN topic < 0.92 THEN 'streak_at_risk'
      ELSE 'photo_reminder'
    END)::notification_type,
    (CASE
      WHEN created > now() - interval '1 day' AND outcome < 0.2 THEN 'pending'
      WHEN outcome < 0.93 THEN 'sent'
      ELSE 'failed'
    END)::notification_status,
    created, created, seeded.ids[1 + g % 1000]
  FROM drawn, seeded;
  ANALYZE notifications;
`

describe.skipIf(!process.env.DATABASE_URL_TEST)(
  'The hourly tip fatigue read on a year of notifications - Integration',
  () => {
    let pool: pg.Pool

    beforeAll(() => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL_TEST })
    })

    afterAll(async () => {
      await pool.end()
    })

    it('visits about the rows it returns, not the whole table', async () => {
      const now = DateTime.nowUnsafe()
      const { sql, params } = await tipFatigueReadStatement({
        tipsSince: DateTime.toDateUtc(DateTime.subtract(now, { days: 3 })),
        careRemindersSince: DateTime.toDateUtc(
          DateTime.subtract(now, { hours: 12 })
        ),
      })
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        await client.query(SEED)
        const result = await client.query<{
          'QUERY PLAN': ReadonlyArray<{ readonly Plan: PlanNode }>
        }>(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`, [...params])
        const root = pipe(
          Array.head(result.rows),
          Option.flatMap((row) => Array.head(row['QUERY PLAN'])),
          Option.map(({ Plan }) => Plan),
          Option.getOrThrow
        )

        expect(root['Actual Rows']).toBeGreaterThan(0)
        expect(notificationRowsVisited(root)).toBeLessThan(
          2 * root['Actual Rows']
        )
      } finally {
        await client.query('ROLLBACK')
        client.release()
      }
    }, 30_000)
  }
)
