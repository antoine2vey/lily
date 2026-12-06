import { UserRepository } from '@lily/api/repositories/user.repository'
import { Grant } from '@lily/api/services/auth/middleware.types'
import type { JWTError } from '@lily/api/services/jwt/errors'
import { JWTService } from '@lily/api/services/jwt/service'
import type { users } from '@lily/db/schema'
import { ServiceUnavailableError } from '@lily/shared'
import type { UserProfile } from '@lily/shared/auth'
import { Effect, Option, pipe, Redacted } from 'effect'

export interface ValidatedUserResult {
  user: typeof users.$inferSelect
  profile: UserProfile
  grant: Grant
}

const APP_GRANT = Grant.App()

export interface TokenValidationConfig<E> {
  token: Redacted.Redacted<string>
  createError: (message: string) => E
  requireAdmin?: boolean
}

export const validateUserFromToken = <E>(
  config: TokenValidationConfig<E>
): Effect.Effect<
  ValidatedUserResult,
  E | ServiceUnavailableError | JWTError,
  JWTService | UserRepository
> =>
  Effect.gen(function* () {
    const jwtService = yield* JWTService
    const userRepo = yield* UserRepository
    const { token, createError, requireAdmin = false } = config

    const tokenValue = Redacted.value(token)

    const payload = yield* jwtService.verifyAccessToken(tokenValue)
    const grant = Option.match(Option.fromNullishOr(payload.scope), {
      onNone: () => APP_GRANT,
      onSome: (scopes) => Grant.Connection({ scopes: new Set(scopes) }),
    })

    // Check user status from JWT payload (early exit before DB hit)
    if (payload.status !== 'active') {
      return yield* Effect.fail(createError('Account is not active'))
    }

    // Check admin role if required (early exit before DB hit)
    if (requireAdmin && payload.role !== 'admin') {
      return yield* Effect.fail(createError('Insufficient permissions'))
    }

    // No scope names an admin endpoint, so a connection never reaches one
    if (requireAdmin && grant._tag === 'Connection') {
      return yield* Effect.fail(createError('Insufficient permissions'))
    }

    const user = yield* pipe(
      userRepo.findById(payload.sub),
      Effect.catchTag('SqlError', (error) =>
        Effect.logError('Auth user lookup failed', error).pipe(
          Effect.andThen(
            Effect.fail(
              new ServiceUnavailableError({
                message: 'Service temporarily unavailable',
              })
            )
          )
        )
      ),
      Effect.map(Option.fromNullishOr),
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.fail(createError('Authentication failed')),
          onSome: Effect.succeed,
        })
      )
    )

    // Double-check user status from DB (in case it changed after token was issued)
    if (user.status !== 'active') {
      return yield* Effect.fail(createError('Account is not active'))
    }

    if (requireAdmin && user.role !== 'admin') {
      return yield* Effect.fail(createError('Insufficient permissions'))
    }

    const profile: UserProfile = {
      id: user.id,
      email: user.email,
      name: user.name,
      firstName: user.firstName,
      lastName: user.lastName,
      username: Option.getOrUndefined(Option.fromNullishOr(user.name)),
      timezone: Option.getOrUndefined(Option.fromNullishOr(user.timezone)),
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      role: user.role,
      status: user.status,
    }

    return { user, profile, grant }
  })
