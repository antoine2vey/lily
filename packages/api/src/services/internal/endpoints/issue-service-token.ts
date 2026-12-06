import { writeAccount } from '@lily/api/kernel/locks'
import { MagicLinkRepository } from '@lily/api/repositories/magic-link.repository'
import { RefreshTokenRepository } from '@lily/api/repositories/refresh-token.repository'
import { UserRepository } from '@lily/api/repositories/user.repository'
import {
  ACCESS_TOKEN_EXPIRY_SECONDS,
  REFRESH_TOKEN_EXPIRY,
} from '@lily/api/services/auth/constants'
import { normalizeGrantScopes } from '@lily/api/services/auth/middleware.types'
import { deviceTimezone } from '@lily/api/services/helpers/resolve-timezone'
import type { ServiceTokenRequest } from '@lily/api/services/internal/api'
import { JWTService } from '@lily/api/services/jwt/service'
import * as PgDrizzle from '@lily/db/effect-drizzle'
import { AuthError, nowAsDate } from '@lily/shared'
import type { AuthResponse } from '@lily/shared/auth'
import { Array, DateTime, Effect, Option, pipe } from 'effect'
import type { SqlError } from 'effect/sql/SqlError'

/**
 * Issues a service token (JWT) for the user a magic link code names.
 *
 * Validates + consumes the magic link, resolves the email, and issues a JWT.
 * An email without an account gets one, with the browser's zone and language,
 * as the app's sign-up creates it (`verify-magic-link.ts`).
 *
 * This is the core of the MCP → API auth bridge: the MCP server calls this
 * after a user completes the OAuth consent flow to obtain an API JWT. The
 * access token and the refresh token carry the scopes of the request, so
 * every refresh keeps them. A request without scopes gets an app session.
 */
export const issueServiceToken = (
  input: ServiceTokenRequest
): Effect.Effect<
  AuthResponse,
  AuthError | SqlError,
  | MagicLinkRepository
  | RefreshTokenRepository
  | UserRepository
  | JWTService
  | PgDrizzle.PgDrizzle
> =>
  Effect.gen(function* () {
    const userRepo = yield* UserRepository
    const refreshTokenRepo = yield* RefreshTokenRepository
    const jwtService = yield* JWTService
    const db = yield* PgDrizzle.PgDrizzle

    const email: string = yield* resolveEmail(input)

    const existingUser = yield* userRepo.findByEmail(email)
    const user = yield* pipe(
      Option.fromNullishOr(existingUser),
      Option.match({
        onNone: () =>
          userRepo
            .create({
              email,
              emailVerified: true,
              ...deviceTimezone(input.timezone),
              ...(input.language ? { language: input.language } : {}),
            })
            .pipe(
              Effect.flatMap((created) =>
                Effect.fromNullishOr(created).pipe(
                  Effect.mapError(
                    () => new AuthError({ message: 'Failed to create user' })
                  )
                )
              )
            ),
        onSome: (existing) =>
          Effect.gen(function* () {
            if (existing.emailVerified) return existing

            const updated = yield* writeAccount(
              db,
              existing.id,
              {
                emailVerified: true,
                updatedAt: nowAsDate(),
              },
              (written) => written.returning()
            )

            return pipe(
              updated,
              Array.head,
              Option.getOrElse(() => existing)
            )
          }),
      })
    )

    if (user.status !== 'active') {
      return yield* new AuthError({ message: `Account is ${user.status}` })
    }

    const scopes = normalizeGrantScopes(Option.fromNullishOr(input.scopes))
    const accessToken = yield* jwtService.signAccessToken({
      userId: user.id,
      email: user.email,
      role: user.role,
      status: user.status,
      scopes,
    })

    const refreshToken = yield* jwtService.generateRefreshToken
    const refreshTokenHash = yield* jwtService.hashRefreshToken(refreshToken)
    const refreshTokenExpiry = DateTime.toDateUtc(
      DateTime.addDuration(DateTime.nowUnsafe(), REFRESH_TOKEN_EXPIRY)
    )

    yield* refreshTokenRepo.create(
      user.id,
      refreshTokenHash,
      refreshTokenExpiry,
      scopes
    )

    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        firstName: user.firstName,
        lastName: user.lastName,
        username: user.name || undefined,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
        role: user.role,
        status: user.status,
      },
      accessToken,
      refreshToken,
      expiresIn: ACCESS_TOKEN_EXPIRY_SECONDS,
    }
  }).pipe(
    Effect.catchTag('JWTError', (error) =>
      Effect.fail(new AuthError({ message: error.message }))
    ),
    Effect.withSpan('InternalService.issueServiceToken')
  )

const resolveEmail = (input: {
  magicLinkCode: string
}): Effect.Effect<string, AuthError | SqlError, MagicLinkRepository> =>
  Effect.gen(function* () {
    const magicLinkRepo = yield* MagicLinkRepository
    const magicLink = yield* magicLinkRepo.findValidAndMarkUsed(
      input.magicLinkCode
    )

    if (!magicLink) {
      return yield* new AuthError({ message: 'Invalid or expired magic link' })
    }

    return magicLink.email
  })
