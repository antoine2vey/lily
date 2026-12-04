import type { OwnedDeviceTokenId } from '@lily/api/kernel/checked-ids'
import { transitionEach } from '@lily/api/kernel/transition'
import * as PgDrizzle from '@lily/db/effect-drizzle'
import { activityPushTokens, deviceTokens } from '@lily/db/schema'
import { type ActivityPushToken, nowAsDate } from '@lily/shared'
import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  notExists,
  or,
  sql,
} from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { Array, Context, Effect, Layer, Option, pipe } from 'effect'
import type { SqlError } from 'effect/sql/SqlError'

export interface UpsertStartTokenData {
  userId: string
  deviceTokenId: OwnedDeviceTokenId
  token: string
}

export interface CreateActivityTokenData {
  userId: string
  deviceTokenId: OwnedDeviceTokenId
  activityId: string
  token: string
  endsAt: Date
  /** The push-to-start that put the card on the device. */
  startId: string
}

const mapRow = (
  row: typeof activityPushTokens.$inferSelect
): ActivityPushToken => ({
  id: row.id,
  userId: row.userId,
  deviceTokenId: row.deviceTokenId,
  kind: row.kind,
  activityId: row.activityId,
  token: row.token,
  status: row.status,
  startedAt: row.startedAt,
  endsAt: row.endsAt,
  lastConfirmedAt: row.lastConfirmedAt,
  lastFailedAt: row.lastFailedAt,
  lastStartSentAt: row.lastStartSentAt,
  startActivityId: row.startActivityId,
  startConfirmedAt: row.startConfirmedAt,
  updatedAt: row.updatedAt,
})

// INSERT ... RETURNING always yields a row in Postgres; a missing row is a
// framework bug, not a domain case. Die rather than leak `| null` upward.
const requireRow = (
  rows: ReadonlyArray<typeof activityPushTokens.$inferSelect>,
  op: string
): Effect.Effect<ActivityPushToken, never> =>
  pipe(
    Array.head(rows),
    Option.match({
      onNone: () =>
        Effect.die(
          new Error(`activityPushTokenRepository.${op}: INSERT returned no row`)
        ),
      onSome: (row) => Effect.succeed(mapRow(row)),
    })
  )

export interface IActivityPushTokenRepository {
  readonly findStartTokensByUserId: (
    userId: string
  ) => Effect.Effect<ActivityPushToken[], SqlError>
  readonly findActiveActivitiesByUserId: (
    userId: string
  ) => Effect.Effect<ActivityPushToken[], SqlError>
  readonly findActiveActivitiesOnDevice: (
    userId: string,
    deviceTokenId: OwnedDeviceTokenId
  ) => Effect.Effect<ActivityPushToken[], SqlError>
  readonly findAllActiveUpdateTokens: Effect.Effect<
    ActivityPushToken[],
    SqlError
  >
  readonly findByActivityId: (
    activityId: string
  ) => Effect.Effect<ActivityPushToken | null, SqlError>
  readonly upsertStartToken: (
    data: UpsertStartTokenData
  ) => Effect.Effect<ActivityPushToken, SqlError>
  /**
   * None when the device confirmed the card of another start: the row stays
   * with that card.
   */
  readonly createActivity: (
    data: CreateActivityTokenData
  ) => Effect.Effect<Option.Option<ActivityPushToken>, SqlError>
  /** Null when no live row has that activity: it ended or expired already. */
  readonly markEnded: (
    activityId: string
  ) => Effect.Effect<ActivityPushToken | null, SqlError>
  /**
   * `markEnded` for a card whose update token APNs called dead. Null too when
   * the card posted another token since, or the device another card.
   */
  readonly markTokenInvalidated: (
    activityId: string,
    token: string
  ) => Effect.Effect<ActivityPushToken | null, SqlError>
  readonly expireStaleOlderThan: (
    cutoff: Date
  ) => Effect.Effect<number, SqlError>
  readonly markStartTokenConfirmed: (
    userId: string,
    deviceTokenId: string,
    startId: string
  ) => Effect.Effect<number, SqlError>
  readonly endOrphanStartTokens: (
    userId: string,
    keepDeviceTokenId: string
  ) => Effect.Effect<number, SqlError>
  /** Ends no row when the device registered another start token since. */
  readonly markStartTokenInvalidated: (
    deviceTokenId: string,
    token: string
  ) => Effect.Effect<number, SqlError>
  readonly expireUnconfirmedStartTokens: (params: {
    unconfirmedOlderThan: Date
    confirmedOlderThan: Date
  }) => Effect.Effect<number, SqlError>
  readonly claimStartTokens: (
    userId: string,
    deviceTokenIds: readonly string[],
    cutoff: Date,
    activityId: string
  ) => Effect.Effect<ReadonlyArray<string>, SqlError>
  /** Undoes the claim of start `activityId`. A later claim stays. */
  readonly releaseStartClaim: (
    deviceTokenId: string,
    activityId: string
  ) => Effect.Effect<number, SqlError>
}

export class ActivityPushTokenRepository extends Context.Service<
  ActivityPushTokenRepository,
  IActivityPushTokenRepository
>()('ActivityPushTokenRepository') {}

export const ActivityPushTokenRepositoryLive = Layer.effect(
  ActivityPushTokenRepository,
  Effect.gen(function* () {
    const db = yield* PgDrizzle.PgDrizzle

    return {
      findStartTokensByUserId: Effect.fn(
        'ActivityPushTokenRepository.findStartTokensByUserId'
      )(function* (userId: string) {
        const rows = yield* db
          .select()
          .from(activityPushTokens)
          .where(
            and(
              eq(activityPushTokens.userId, userId),
              eq(activityPushTokens.kind, 'start'),
              eq(activityPushTokens.status, 'active')
            )
          )
        return Array.map(rows, mapRow)
      }),

      findActiveActivitiesByUserId: Effect.fn(
        'ActivityPushTokenRepository.findActiveActivitiesByUserId'
      )(function* (userId: string) {
        const rows = yield* db
          .select()
          .from(activityPushTokens)
          .where(
            and(
              eq(activityPushTokens.userId, userId),
              eq(activityPushTokens.kind, 'update'),
              eq(activityPushTokens.status, 'active')
            )
          )
        return Array.map(rows, mapRow)
      }),

      findActiveActivitiesOnDevice: Effect.fn(
        'ActivityPushTokenRepository.findActiveActivitiesOnDevice'
      )(function* (userId: string, deviceTokenId: OwnedDeviceTokenId) {
        const rows = yield* db
          .select()
          .from(activityPushTokens)
          .where(
            and(
              eq(activityPushTokens.userId, userId),
              eq(activityPushTokens.deviceTokenId, deviceTokenId),
              eq(activityPushTokens.kind, 'update'),
              eq(activityPushTokens.status, 'active')
            )
          )
        return Array.map(rows, mapRow)
      }),

      // Reconciliation sweep — recovers activities left stuck after a dropped
      // CareLogCreated event.
      findAllActiveUpdateTokens: Effect.gen(function* () {
        const rows = yield* db
          .select()
          .from(activityPushTokens)
          .where(
            and(
              eq(activityPushTokens.kind, 'update'),
              eq(activityPushTokens.status, 'active')
            )
          )
        return Array.map(rows, mapRow)
      }).pipe(
        Effect.withSpan('ActivityPushTokenRepository.findAllActiveUpdateTokens')
      ),

      findByActivityId: Effect.fn(
        'ActivityPushTokenRepository.findByActivityId'
      )(function* (activityId: string) {
        const [row] = yield* db
          .select()
          .from(activityPushTokens)
          .where(eq(activityPushTokens.activityId, activityId))
          .limit(1)
        return row ? mapRow(row) : null
      }),

      // Apple rotates push-to-start tokens per device; upsert on
      // (deviceTokenId, kind) replaces the previous token. A registration
      // that brings back an ended or expired row restarts both clocks that
      // expireUnconfirmedStartTokens reads. With the old ones, the next sweep
      // expires the row again.
      upsertStartToken: Effect.fn(
        'ActivityPushTokenRepository.upsertStartToken'
      )(function* (data: UpsertStartTokenData) {
        const rows = yield* db
          .insert(activityPushTokens)
          .values({
            userId: data.userId,
            deviceTokenId: data.deviceTokenId,
            kind: 'start',
            token: data.token,
            status: 'active',
            startedAt: nowAsDate(),
          })
          .onConflictDoUpdate({
            target: [activityPushTokens.deviceTokenId, activityPushTokens.kind],
            set: {
              token: data.token,
              userId: data.userId,
              status: 'active',
              startedAt: sql`CASE WHEN ${activityPushTokens.status} = 'active' THEN ${activityPushTokens.startedAt} ELSE excluded.started_at END`,
              lastConfirmedAt: sql`CASE WHEN ${activityPushTokens.status} = 'active' THEN ${activityPushTokens.lastConfirmedAt} END`,
              updatedAt: nowAsDate(),
            },
          })
          .returning()
        return yield* requireRow(rows, 'upsertStartToken')
      }),

      // A device has at most one UPDATE row (unique on device_token_id, kind);
      // starting a new activity replaces the previous one. The soft TTL reads
      // started_at as the age of the activity, so a new activity takes a new
      // one, and the same activity posting a rotated token keeps its own.
      // The app posts every card iOS lists as running, and the posts race, so
      // once the device confirmed the card of its last start, the row belongs
      // to that card and a card of any other start cannot take it (#536).
      createActivity: Effect.fn('ActivityPushTokenRepository.createActivity')(
        function* (data: CreateActivityTokenData) {
          const startRow = alias(activityPushTokens, 'start_row')
          const rows = yield* db
            .insert(activityPushTokens)
            .values({
              userId: data.userId,
              deviceTokenId: data.deviceTokenId,
              kind: 'update',
              activityId: data.activityId,
              token: data.token,
              status: 'active',
              startedAt: nowAsDate(),
              endsAt: data.endsAt,
            })
            .onConflictDoUpdate({
              target: [
                activityPushTokens.deviceTokenId,
                activityPushTokens.kind,
              ],
              set: {
                userId: data.userId,
                activityId: data.activityId,
                token: data.token,
                status: 'active',
                startedAt: sql`CASE WHEN ${activityPushTokens.activityId} IS DISTINCT FROM excluded.activity_id THEN excluded.started_at ELSE ${activityPushTokens.startedAt} END`,
                endsAt: data.endsAt,
                lastFailedAt: null,
                updatedAt: nowAsDate(),
              },
              setWhere: notExists(
                db
                  .select({ id: startRow.id })
                  .from(startRow)
                  .where(
                    and(
                      eq(
                        startRow.deviceTokenId,
                        activityPushTokens.deviceTokenId
                      ),
                      eq(startRow.kind, 'start'),
                      isNotNull(startRow.startConfirmedAt),
                      ne(startRow.startActivityId, data.startId)
                    )
                  )
              ),
            })
            .returning()
          return Option.map(Array.head(rows), mapRow)
        }
      ),

      markEnded: Effect.fn('ActivityPushTokenRepository.markEnded')(function* (
        activityId: string
      ) {
        const [row] = yield* transitionEach(db, 'ActivityToken', {
          from: ['active'],
          to: 'ended',
          where: eq(activityPushTokens.activityId, activityId),
        })
        return row ? mapRow(row) : null
      }),

      markTokenInvalidated: Effect.fn(
        'ActivityPushTokenRepository.markTokenInvalidated'
      )(function* (activityId: string, token: string) {
        const [row] = yield* transitionEach(db, 'ActivityToken', {
          from: ['active'],
          to: 'ended',
          also: { lastFailedAt: nowAsDate() },
          where: and(
            eq(activityPushTokens.activityId, activityId),
            eq(activityPushTokens.token, token)
          ),
        })
        return row ? mapRow(row) : null
      }),

      expireStaleOlderThan: Effect.fn(
        'ActivityPushTokenRepository.expireStaleOlderThan'
      )(function* (cutoff: Date) {
        const rows = yield* transitionEach(db, 'ActivityToken', {
          from: ['active'],
          to: 'expired',
          where: and(
            eq(activityPushTokens.kind, 'update'),
            lt(activityPushTokens.startedAt, cutoff)
          ),
        })
        return Array.length(rows)
      }),

      // Ground truth: an `update` row arriving for a (userId, deviceTokenId)
      // pair proves the start-token for that pair successfully delivered to
      // the device. Stamp the start-row so the eviction sweep won't kill it.
      // A post confirms the last start only when it names that one: the app
      // re-posts every card on screen when it launches.
      markStartTokenConfirmed: Effect.fn(
        'ActivityPushTokenRepository.markStartTokenConfirmed'
      )(function* (userId: string, deviceTokenId: string, startId: string) {
        const now = nowAsDate()
        const rows = yield* db
          .update(activityPushTokens)
          .set({
            lastConfirmedAt: now,
            startConfirmedAt: sql`CASE WHEN ${activityPushTokens.startActivityId} = ${startId} THEN ${now.toISOString()}::timestamptz ELSE ${activityPushTokens.startConfirmedAt} END`,
            updatedAt: now,
          })
          .where(
            and(
              eq(activityPushTokens.userId, userId),
              eq(activityPushTokens.deviceTokenId, deviceTokenId),
              eq(activityPushTokens.kind, 'start')
            )
          )
          .returning({ id: activityPushTokens.id })
        return Array.length(rows)
      }),

      // Called when a fresh start-token registers. Marks any *other* start
      // rows for the same user as `ended`, but only if the underlying
      // device_token is no longer active — preserves multi-device users.
      endOrphanStartTokens: Effect.fn(
        'ActivityPushTokenRepository.endOrphanStartTokens'
      )(function* (userId: string, keepDeviceTokenId: string) {
        const rows = yield* transitionEach(db, 'ActivityToken', {
          from: ['active'],
          to: 'ended',
          also: { updatedAt: nowAsDate() },
          where: and(
            eq(activityPushTokens.userId, userId),
            eq(activityPushTokens.kind, 'start'),
            ne(activityPushTokens.deviceTokenId, keepDeviceTokenId),
            sql`EXISTS (SELECT 1 FROM ${deviceTokens} dt WHERE dt.id = ${activityPushTokens.deviceTokenId} AND dt.is_active = false)`
          ),
        })
        return Array.length(rows)
      }),

      // Targeted invalidation: APNs returned BadDeviceToken/Unregistered for
      // the token of a device's start-row, so mark the row `ended` while it
      // still holds that token. The next registration re-activates it with
      // whatever token the device vends; for a genuinely
      // bad token (e.g. a dev-build sandbox token) it simply retries until the
      // device provides a valid one — harmless now that retiring no longer
      // touches `device_tokens.is_active` (see retire-start-token.ts).
      markStartTokenInvalidated: Effect.fn(
        'ActivityPushTokenRepository.markStartTokenInvalidated'
      )(function* (deviceTokenId: string, token: string) {
        const rows = yield* transitionEach(db, 'ActivityToken', {
          from: ['active'],
          to: 'ended',
          also: { updatedAt: nowAsDate() },
          where: and(
            eq(activityPushTokens.deviceTokenId, deviceTokenId),
            eq(activityPushTokens.kind, 'start'),
            eq(activityPushTokens.token, token)
          ),
        })
        return Array.length(rows)
      }),

      // Stamp the moment a push-to-start was dispatched to these devices, and
      // the activity id it carries. The stamp enforces the start cooldown (see
      // sendStarts in services/live-activity/cards.ts) and is written BEFORE
      // the APNs call, so a retry after a timeout cannot double-start.
      claimStartTokens: Effect.fn(
        'ActivityPushTokenRepository.claimStartTokens'
      )(function* (
        userId: string,
        deviceTokenIds: readonly string[],
        cutoff: Date,
        activityId: string
      ) {
        if (deviceTokenIds.length === 0) return []
        const rows = yield* db
          .update(activityPushTokens)
          .set({
            lastStartSentAt: nowAsDate(),
            startActivityId: activityId,
            startConfirmedAt: null,
            updatedAt: nowAsDate(),
          })
          .where(
            and(
              eq(activityPushTokens.userId, userId),
              eq(activityPushTokens.kind, 'start'),
              eq(activityPushTokens.status, 'active'),
              inArray(activityPushTokens.deviceTokenId, [...deviceTokenIds]),
              or(
                isNull(activityPushTokens.lastStartSentAt),
                lt(activityPushTokens.lastStartSentAt, cutoff),
                isNotNull(activityPushTokens.startConfirmedAt)
              )
            )
          )
          .returning({ deviceTokenId: activityPushTokens.deviceTokenId })
        return Array.map(rows, (row) => row.deviceTokenId)
      }),

      releaseStartClaim: Effect.fn(
        'ActivityPushTokenRepository.releaseStartClaim'
      )(function* (deviceTokenId: string, activityId: string) {
        const rows = yield* db
          .update(activityPushTokens)
          .set({
            lastStartSentAt: null,
            startActivityId: null,
            updatedAt: nowAsDate(),
          })
          .where(
            and(
              eq(activityPushTokens.deviceTokenId, deviceTokenId),
              eq(activityPushTokens.kind, 'start'),
              eq(activityPushTokens.startActivityId, activityId)
            )
          )
          .returning({ id: activityPushTokens.id })
        return Array.length(rows)
      }),

      // Background sweep: kills start-tokens that have never been confirmed
      // (likely never delivered to a device) past `unconfirmedOlderThan`, and
      // tokens not heard from in `confirmedOlderThan` (Apple has likely
      // rotated them since). Both bounds are caller-controlled.
      expireUnconfirmedStartTokens: Effect.fn(
        'ActivityPushTokenRepository.expireUnconfirmedStartTokens'
      )(function* (params: {
        unconfirmedOlderThan: Date
        confirmedOlderThan: Date
      }) {
        const rows = yield* transitionEach(db, 'ActivityToken', {
          from: ['active'],
          to: 'expired',
          also: { updatedAt: nowAsDate() },
          where: and(
            eq(activityPushTokens.kind, 'start'),
            or(
              and(
                isNull(activityPushTokens.lastConfirmedAt),
                lt(activityPushTokens.startedAt, params.unconfirmedOlderThan)
              ),
              lt(activityPushTokens.lastConfirmedAt, params.confirmedOlderThan)
            )
          ),
        })
        return Array.length(rows)
      }),
    }
  })
)
