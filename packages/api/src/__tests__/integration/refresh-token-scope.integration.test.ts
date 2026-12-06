import { RefreshTokenRepositoryLive } from '@lily/api/repositories/refresh-token.repository'
import { UserRepositoryLive } from '@lily/api/repositories/user.repository'
import { AuthApi } from '@lily/api/services/auth/api'
import { refreshToken } from '@lily/api/services/auth/endpoints/refresh-token'
import { withInfraErrorsAsDefect } from '@lily/api/services/helpers/error-handling'
import { JWTService, JWTServiceLive } from '@lily/api/services/jwt/service'
import { RateLimiterServiceLive } from '@lily/api/services/rate-limiter/service'
import { DrizzleLive } from '@lily/db'
import * as schema from '@lily/db/schema'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import {
  ConfigProvider,
  Effect,
  FileSystem,
  Layer,
  Logger,
  Path,
  References,
} from 'effect'
import { Etag, HttpPlatform, HttpRouter } from 'effect/http'
import { HttpApi, HttpApiBuilder, HttpApiGroup } from 'effect/http-api'
import * as jose from 'jose'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const RefreshApi = HttpApi.make('Api').add(
  HttpApiGroup.make('auth').add(AuthApi.endpoints.refreshToken)
)

const RefreshLive = HttpApiBuilder.group(RefreshApi, 'auth', (handlers) =>
  handlers.handle('refreshToken', ({ payload }) =>
    refreshToken(payload).pipe(withInfraErrorsAsDefect)
  )
)

const ConfigLive = ConfigProvider.layer(
  ConfigProvider.fromUnknown({
    DATABASE_URL: process.env.DATABASE_URL_TEST,
    JWT_SECRET: 'refresh-token-scope-integration-secret',
  })
)

const JwtLive = JWTServiceLive.pipe(Layer.provide(ConfigLive))

const warnings: { message: unknown; annotations: unknown }[] = []

const captureWarnings = Logger.make(({ logLevel, message, fiber }) => {
  if (logLevel === 'Warn') {
    warnings.push({
      message,
      annotations: fiber.getRef(References.CurrentLogAnnotations),
    })
  }
})

const ServicesLive = Layer.mergeAll(
  RefreshTokenRepositoryLive,
  UserRepositoryLive,
  RateLimiterServiceLive,
  JwtLive,
  Logger.layer([captureWarnings])
).pipe(Layer.provideMerge(DrizzleLive), Layer.provide(ConfigLive))

const hashOf = (token: string) =>
  Effect.runPromise(
    JWTService.use((jwt) => jwt.hashRefreshToken(token)).pipe(
      Effect.provide(JwtLive)
    )
  )

const PlatformLive = Layer.mergeAll(
  Path.layer,
  Etag.layer,
  HttpPlatform.layer
).pipe(Layer.provideMerge(FileSystem.layerNoop({})))

interface Refreshed {
  readonly status: number
  readonly accessToken: string
  readonly refreshToken: string
}

describe.skipIf(!process.env.DATABASE_URL_TEST)(
  'A refresh keeps the scopes of its stored token - Integration',
  () => {
    let pool: pg.Pool
    let db: ReturnType<typeof drizzle<typeof schema>>
    let web: {
      readonly handler: (request: Request) => Promise<Response>
      readonly dispose: () => Promise<void>
    }

    const user = async () => {
      const [row] = await db
        .insert(schema.users)
        .values({
          email: `refresh-scope-${crypto.randomUUID()}@example.com`,
          name: `refresh_scope_${crypto.randomUUID()}`,
          emailVerified: true,
        })
        .returning()
      if (!row) throw new Error('user insert returned nothing')
      return row.id
    }

    /** Stores a refresh token the way `psql` would, with a raw `scopes` literal. */
    const storedToken = async (scopes: string | null) => {
      const userId = await user()
      const token = crypto.randomUUID()
      await db.execute(sql`
        INSERT INTO refresh_tokens (user_id, token_hash, expires_at, scopes)
        VALUES (${userId}, ${await hashOf(token)}, now() + interval '1 day', ${scopes}::text[])
      `)
      return { userId, token }
    }

    const refresh = async (
      body: Record<string, unknown>
    ): Promise<Refreshed> => {
      const response = await web.handler(
        new Request('http://lily.test/auth/refresh', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
      )
      const json: Partial<Refreshed> = await response.json()
      return {
        status: response.status,
        accessToken: json.accessToken ?? '',
        refreshToken: json.refreshToken ?? '',
      }
    }

    const scopeClaim = (accessToken: string) =>
      jose.decodeJwt(accessToken).scope

    const storedScopes = async (token: string) => {
      const rows = await db
        .select({ scopes: schema.refreshTokens.scopes })
        .from(schema.refreshTokens)
        .where(eq(schema.refreshTokens.tokenHash, await hashOf(token)))
      return rows.map((row) => row.scopes)
    }

    const tokenCount = async (userId: string) =>
      (
        await db
          .select({ id: schema.refreshTokens.id })
          .from(schema.refreshTokens)
          .where(eq(schema.refreshTokens.userId, userId))
      ).length

    beforeAll(() => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL_TEST })
      db = drizzle(pool, { schema })
      web = HttpRouter.toWebHandler(
        HttpApiBuilder.layer(RefreshApi).pipe(
          Layer.provide(RefreshLive),
          HttpRouter.provideRequest(ServicesLive),
          Layer.provide(PlatformLive)
        ),
        { disableLogger: true }
      )
    })

    afterAll(async () => {
      await web.dispose()
      await pool.end()
    })

    it('signs the stored scopes and copies them to the rotated row', async () => {
      const { token } = await storedToken('{plants:read}')

      const refreshed = await refresh({ refreshToken: token })

      expect({
        status: refreshed.status,
        scope: scopeClaim(refreshed.accessToken),
        rotated: await storedScopes(refreshed.refreshToken),
      }).toEqual({
        status: 200,
        scope: 'plants:read',
        rotated: [['plants:read']],
      })
    })

    it('signs no scope claim for an app token and keeps the rotated row null', async () => {
      const { token } = await storedToken(null)

      const refreshed = await refresh({ refreshToken: token })

      expect({
        status: refreshed.status,
        hasScope: 'scope' in jose.decodeJwt(refreshed.accessToken),
        rotated: await storedScopes(refreshed.refreshToken),
      }).toEqual({ status: 200, hasScope: false, rotated: [null] })
    })

    it('ignores a scope the request body asks for', async () => {
      const scoped = await storedToken('{plants:read}')
      const app = await storedToken(null)

      const widened = await refresh({
        refreshToken: scoped.token,
        scope: 'plants:read plants:write',
        scopes: ['plants:write'],
      })
      const narrowed = await refresh({
        refreshToken: app.token,
        scope: 'plants:read',
      })

      expect({
        widened: scopeClaim(widened.accessToken),
        widenedRow: await storedScopes(widened.refreshToken),
        narrowed: 'scope' in jose.decodeJwt(narrowed.accessToken),
      }).toEqual({
        widened: 'plants:read',
        widenedRow: [['plants:read']],
        narrowed: false,
      })
    })

    it('signs the same scopes for a repeat inside the grace window', async () => {
      const { token } = await storedToken('{plants:read,account:read}')

      const first = await refresh({ refreshToken: token })
      const repeat = await refresh({ refreshToken: token })

      expect({
        statuses: [first.status, repeat.status],
        scopes: [scopeClaim(first.accessToken), scopeClaim(repeat.accessToken)],
        rows: [
          ...(await storedScopes(first.refreshToken)),
          ...(await storedScopes(repeat.refreshToken)),
        ],
      }).toEqual({
        statuses: [200, 200],
        scopes: ['plants:read account:read', 'plants:read account:read'],
        rows: [
          ['plants:read', 'account:read'],
          ['plants:read', 'account:read'],
        ],
      })
    })

    it('keeps the scopes along a chain of rotations', async () => {
      const { token } = await storedToken('{plants:read}')

      const second = await refresh({ refreshToken: token })
      const third = await refresh({ refreshToken: second.refreshToken })

      expect({
        status: third.status,
        scope: scopeClaim(third.accessToken),
        rotated: await storedScopes(third.refreshToken),
      }).toEqual({
        status: 200,
        scope: 'plants:read',
        rotated: [['plants:read']],
      })
    })

    it('signs and stores each scope once, in a fixed order', async () => {
      const { token } = await storedToken(
        '{plants:write,plants:read,plants:write}'
      )

      const refreshed = await refresh({ refreshToken: token })

      expect({
        status: refreshed.status,
        scope: scopeClaim(refreshed.accessToken),
        rotated: await storedScopes(refreshed.refreshToken),
      }).toEqual({
        status: 200,
        scope: 'plants:read plants:write',
        rotated: [['plants:read', 'plants:write']],
      })
    })

    it.each([
      ['an empty list', '{}'],
      ['a name that is no scope', '{plants:read,plants:admin}'],
    ])(
      'refuses a stored token whose scopes are %s, and says why in a warning',
      async (_, scopes) => {
        warnings.length = 0
        const { userId, token } = await storedToken(scopes)

        const refreshed = await refresh({ refreshToken: token })

        expect({
          status: refreshed.status,
          tokens: await tokenCount(userId),
        }).toEqual({ status: 401, tokens: 1 })
        expect(warnings).toEqual([
          {
            message: [
              'Refresh token scopes are not a grant, so the token is refused',
            ],
            annotations: expect.objectContaining({
              scopes: scopes === '{}' ? [] : ['plants:read', 'plants:admin'],
            }),
          },
        ])
      }
    )
  }
)
