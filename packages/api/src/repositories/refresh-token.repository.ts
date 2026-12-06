import {
  type GrantScopes,
  normalizeGrantScopes,
} from '@lily/api/services/auth/middleware.types'
import * as PgDrizzle from '@lily/db/effect-drizzle'
import { refreshTokens } from '@lily/db/schema/auth'
import { nowAsDate } from '@lily/shared'
import { Scope } from '@lily/shared/auth'
import { eq, lt } from 'drizzle-orm'
import {
  Array,
  Context,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  pipe,
  Schema,
} from 'effect'
import type { SqlError } from 'effect/sql/SqlError'

type RefreshTokenRow = typeof refreshTokens.$inferSelect

export interface RefreshToken extends Omit<RefreshTokenRow, 'scopes'> {
  readonly scopes: GrantScopes
}

const StoredScopes = Schema.NullOr(Schema.NonEmptyArray(Scope))

/**
 * A row whose `scopes` are neither null nor a non-empty list of known scopes
 * reads as no token, because reading it as the app would widen its grant.
 */
const fromRow = (row: RefreshTokenRow): Effect.Effect<RefreshToken | null> =>
  Option.match(Schema.decodeUnknownOption(StoredScopes)(row.scopes), {
    onNone: () =>
      Effect.logWarning(
        'Refresh token scopes are not a grant, so the token is refused'
      ).pipe(
        Effect.annotateLogs({ refreshTokenId: row.id, scopes: row.scopes }),
        Effect.as(null)
      ),
    onSome: (scopes) =>
      Effect.succeed({ ...row, scopes: Option.fromNullishOr(scopes) }),
  })

const firstToken = (
  rows: ReadonlyArray<RefreshTokenRow>
): Effect.Effect<RefreshToken | null> =>
  Option.match(Array.head(rows), {
    onNone: () => Effect.succeed(null),
    onSome: fromRow,
  })

export interface IRefreshTokenRepository {
  readonly create: (
    userId: string,
    tokenHash: string,
    expiresAt: Date,
    scopes: GrantScopes
  ) => Effect.Effect<RefreshToken | null, SqlError>
  readonly findValidByTokenHash: (
    tokenHash: string,
    rotationGraceMs?: number
  ) => Effect.Effect<RefreshToken | null, SqlError>
  readonly revoke: (id: string) => Effect.Effect<RefreshToken | null, SqlError>
  readonly revokeAllForUser: (userId: string) => Effect.Effect<number, SqlError>
  readonly deleteExpired: Effect.Effect<number, SqlError>
}

export class RefreshTokenRepository extends Context.Service<
  RefreshTokenRepository,
  IRefreshTokenRepository
>()('RefreshTokenRepository') {}

export const RefreshTokenRepositoryLive = Layer.effect(
  RefreshTokenRepository,
  Effect.gen(function* () {
    const db = yield* PgDrizzle.PgDrizzle

    return {
      create: Effect.fn('RefreshTokenRepository.create')(function* (
        userId: string,
        tokenHash: string,
        expiresAt: Date,
        scopes: GrantScopes
      ) {
        const results = yield* db
          .insert(refreshTokens)
          .values({
            userId,
            tokenHash,
            expiresAt,
            scopes: pipe(
              normalizeGrantScopes(scopes),
              Option.map((names): string[] => Array.copy(names)),
              Option.getOrNull
            ),
          })
          .returning()

        return yield* firstToken(results)
      }),

      findValidByTokenHash: Effect.fn(
        'RefreshTokenRepository.findValidByTokenHash'
      )(function* (tokenHash: string, rotationGraceMs = 0) {
        const now = DateTime.makeUnsafe(nowAsDate())
        const results = yield* db
          .select()
          .from(refreshTokens)
          .where(eq(refreshTokens.tokenHash, tokenHash))

        const record = yield* firstToken(results)

        if (!record) {
          return null
        }

        const notExpired = DateTime.isGreaterThan(
          DateTime.makeUnsafe(record.expiresAt),
          now
        )

        // Active token, or one rotated so recently it's still inside the
        // grace window (covers concurrent refreshes racing on rotation)
        const notRevoked = pipe(
          Option.fromNullishOr(record.revokedAt),
          Option.match({
            onNone: () => true,
            onSome: (revokedAt) =>
              rotationGraceMs > 0 &&
              Duration.toMillis(
                DateTime.distance(DateTime.makeUnsafe(revokedAt), now)
              ) <= rotationGraceMs,
          })
        )

        if (notExpired && notRevoked) {
          return record
        }
        return null
      }),

      revoke: Effect.fn('RefreshTokenRepository.revoke')(function* (
        id: string
      ) {
        const results = yield* db
          .update(refreshTokens)
          .set({
            revokedAt: nowAsDate(),
          })
          .where(eq(refreshTokens.id, id))
          .returning()

        return yield* firstToken(results)
      }),

      // Deletes rather than stamping `revokedAt`: a revoked row stays usable
      // for the rotation grace window, which must not outlive a logout.
      revokeAllForUser: Effect.fn('RefreshTokenRepository.revokeAllForUser')(
        function* (userId: string) {
          const results = yield* db
            .delete(refreshTokens)
            .where(eq(refreshTokens.userId, userId))
            .returning()

          return results.length
        }
      ),

      // A revoked row stays until it expires. Nothing reads it after the
      // rotation grace window, and its expiry bounds how long it is kept.
      deleteExpired: Effect.gen(function* () {
        const result = yield* db
          .delete(refreshTokens)
          .where(lt(refreshTokens.expiresAt, nowAsDate()))
          .returning({ id: refreshTokens.id })

        return result.length
      }).pipe(Effect.withSpan('RefreshTokenRepository.deleteExpired')),
    }
  })
)
