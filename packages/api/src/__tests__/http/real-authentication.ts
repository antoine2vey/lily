import { BunFileSystem, BunPath } from '@effect/platform-bun'
import { mockUsers } from '@lily/api/__tests__/fixtures/users'
import { createMockUserRepository } from '@lily/api/__tests__/mocks/user.repository'
import { AuthenticationBase } from '@lily/api/services/auth/middleware.impl'
import { JWTService, JWTServiceLive } from '@lily/api/services/jwt/service'
import type { Scope } from '@lily/shared/auth'
import { ConfigProvider, Effect, Layer, Option } from 'effect'
import { Etag, HttpPlatform } from 'effect/http'

/** The account every token below signs for, one of `mockUsers`. */
export const userId = 'user-1'

const JwtLive = JWTServiceLive.pipe(
  Layer.provide(
    ConfigProvider.layer(
      ConfigProvider.fromUnknown({ JWT_SECRET: 'real-authentication-secret' })
    )
  )
)

/** The `Authentication` middleware the API runs, over signed JWTs. */
export const RealAuthenticationLive = AuthenticationBase.pipe(
  Layer.provide(JwtLive),
  Layer.provide(createMockUserRepository([...mockUsers]))
)

export const PlatformLive = Layer.mergeAll(
  BunPath.layer,
  Etag.layer,
  HttpPlatform.layer
).pipe(Layer.provideMerge(BunFileSystem.layer))

/** An app token without `scopes`, or a connection token with them. */
export const tokenFor = (scopes?: readonly [Scope, ...Scope[]]) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const jwt = yield* JWTService
      return yield* jwt.signAccessToken({
        userId,
        email: 'test@example.com',
        role: 'user',
        status: 'active',
        scopes: Option.fromNullishOr(scopes),
      })
    }).pipe(Effect.provide(JwtLive))
  )
