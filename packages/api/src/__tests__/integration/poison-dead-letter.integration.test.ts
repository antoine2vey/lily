import { createMockActivityPushTokenRepository } from '@lily/api/__tests__/mocks/activity-push-token.repository'
import { createMockAlerter } from '@lily/api/__tests__/mocks/alerter'
import { createMockCanopyRepository } from '@lily/api/__tests__/mocks/canopy.repository'
import { createMockCareLogRepository } from '@lily/api/__tests__/mocks/care-log.repository'
import { createMockCareScheduleRepository } from '@lily/api/__tests__/mocks/care-schedule.repository'
import { createMockDelegationRepository } from '@lily/api/__tests__/mocks/delegation.repository'
import { createMockDeviceTokenRepository } from '@lily/api/__tests__/mocks/device-token.repository'
import { createMockPlantRepository } from '@lily/api/__tests__/mocks/plant.repository'
import { createSuccessPushService } from '@lily/api/__tests__/mocks/push.service'
import { createInMemoryRedisQueue } from '@lily/api/__tests__/mocks/redis-queue'
import { createMockUserRepository } from '@lily/api/__tests__/mocks/user.repository'
import { DeadLetterRepositoryLive } from '@lily/api/repositories/dead-letter.repository'
import { NotificationRepositoryLive } from '@lily/api/repositories/notification.repository'
import { NotificationDeliveryLive } from '@lily/api/repositories/notification-delivery.repository'
import { MessageQueue } from '@lily/api/services/message-queue/service'
import { consumeNext } from '@lily/api/services/notification-scheduler/worker'
import { DrizzleLive, PgLive } from '@lily/db'
import * as schema from '@lily/db/schema'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { ConfigProvider, Effect, Layer, References } from 'effect'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

describe.skipIf(!process.env.DATABASE_URL_TEST)(
  'Poison queue entries - Integration',
  () => {
    let pool: pg.Pool
    let db: ReturnType<typeof drizzle>

    const RepositoriesLive = Layer.mergeAll(
      NotificationRepositoryLive,
      NotificationDeliveryLive,
      DeadLetterRepositoryLive
    ).pipe(
      Layer.provide(DrizzleLive),
      Layer.provideMerge(PgLive),
      Layer.provide(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({
            DATABASE_URL: process.env.DATABASE_URL_TEST,
          })
        )
      )
    )

    beforeAll(() => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL_TEST })
      db = drizzle(pool, { schema })
    })

    beforeEach(async () => {
      await db.execute(sql`TRUNCATE TABLE dead_letter_messages`)
    })

    afterAll(async () => {
      await pool.end()
    })

    const consume = (raw: string) => {
      const { queue, acked } = createInMemoryRedisQueue([raw])
      const alerter = createMockAlerter()
      return Effect.runPromise(
        consumeNext.pipe(
          Effect.provide(
            Layer.mergeAll(
              RepositoriesLive,
              alerter.layer,
              Layer.succeed(MessageQueue, queue),
              createSuccessPushService,
              createMockDeviceTokenRepository([]),
              createMockActivityPushTokenRepository(),
              createMockCareScheduleRepository(),
              createMockCareLogRepository([]),
              createMockUserRepository([]),
              createMockDelegationRepository(),
              createMockCanopyRepository([]),
              createMockPlantRepository({ plants: [] })
            )
          ),
          Effect.provideService(References.MinimumLogLevel, 'None')
        )
      ).then(() => ({ acked, alerts: alerter.events }))
    }

    it.each([
      ['a JSON null', 'null', 'null'],
      [
        'an object holding an escaped NUL',
        '{"id":"msg-nul","note":"a\\u0000b"}',
        '{"id":"msg-nul","note":"a\\u0000b"}',
      ],
      ['text holding a NUL character', 'not json \u0000', 'not json \\u0000'],
    ])(
      'stores %s in the dead letter table, acks it and alerts once',
      async (_, raw, storedPayload) => {
        const { acked, alerts } = await consume(raw)

        const stored = await db.execute(
          sql`SELECT jsonb_typeof(payload) AS type, payload #>> '{}' AS text FROM dead_letter_messages`
        )
        expect(stored.rows).toEqual([{ type: 'string', text: storedPayload }])
        expect(acked).toEqual([raw])
        expect(alerts).toHaveLength(1)
      }
    )

    it.each([
      [
        'an id holding a NUL',
        '{"id":"m\\u0000x","topic":"bogus"}',
        'unknown',
        'string',
      ],
      [
        'an unpaired surrogate',
        '{"id":"m-sur","x":"\\ud800"}',
        'm-sur',
        'string',
      ],
      [
        'notification ids that are not UUIDs',
        '{"id":"m-uuid","topic":"bogus","payload":{"notificationIds":["nope"]}}',
        'm-uuid',
        'object',
      ],
      [
        'a retry count of 1e20',
        '{"id":"m-huge","topic":"bogus","retryCount":1e20}',
        'm-huge',
        'object',
      ],
      [
        'arrays nested 2000 deep',
        `${'['.repeat(2000)}${']'.repeat(2000)}`,
        'unknown',
        'string',
      ],
    ])(
      'dead-letters an entry with %s, acks it and alerts once',
      async (_, raw, originalMessageId, type) => {
        const { acked, alerts } = await consume(raw)

        const stored = await db.execute(
          sql`SELECT original_message_id, retry_count, jsonb_typeof(payload) AS type FROM dead_letter_messages`
        )
        expect(stored.rows).toEqual([
          { original_message_id: originalMessageId, retry_count: 0, type },
        ])
        expect(acked).toEqual([raw])
        expect(alerts).toHaveLength(1)
      }
    )

    it('runs the discard again when Postgres ends it at the dead letter, and keeps the entry as JSON', async () => {
      await pool.query(`
        CREATE FUNCTION deadlock_first_dead_letter() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
          IF nextval('deadlock_dead_letter_runs') = 1 THEN
            RAISE EXCEPTION 'deadlock detected' USING ERRCODE = '40P01';
          END IF;
          RETURN NULL;
        END $$`)
      await pool.query('CREATE SEQUENCE deadlock_dead_letter_runs')
      await pool.query(
        `CREATE TRIGGER deadlock_first_dead_letter AFTER INSERT ON dead_letter_messages FOR EACH ROW EXECUTE FUNCTION deadlock_first_dead_letter()`
      )
      const raw = '{"id":"msg-deadlock","topic":"bogus"}'
      try {
        const { acked, alerts } = await consume(raw)

        const stored = await db.execute(
          sql`SELECT original_message_id, jsonb_typeof(payload) AS type FROM dead_letter_messages`
        )
        expect(stored.rows).toEqual([
          { original_message_id: 'msg-deadlock', type: 'object' },
        ])
        expect(acked).toEqual([raw])
        expect(alerts).toHaveLength(1)
      } finally {
        await pool.query(
          'DROP TRIGGER deadlock_first_dead_letter ON dead_letter_messages'
        )
        await pool.query('DROP FUNCTION deadlock_first_dead_letter()')
        await pool.query('DROP SEQUENCE deadlock_dead_letter_runs')
      }
    })
  }
)
