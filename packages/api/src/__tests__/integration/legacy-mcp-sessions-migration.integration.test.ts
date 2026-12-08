import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { RefreshTokenRepositoryLive } from '@lily/api/repositories/refresh-token.repository'
import { UserRepositoryLive } from '@lily/api/repositories/user.repository'
import { AuthApi } from '@lily/api/services/auth/api'
import { refreshToken } from '@lily/api/services/auth/endpoints/refresh-token'
import { withInfraErrorsAsDefect } from '@lily/api/services/helpers/error-handling'
import { JWTService, JWTServiceLive } from '@lily/api/services/jwt/service'
import { RateLimiterServiceLive } from '@lily/api/services/rate-limiter/service'
import { DrizzleLive } from '@lily/db'
import * as schema from '@lily/db/schema'
import { eq, inArray, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import {
  Array,
  ConfigProvider,
  Effect,
  FileSystem,
  Layer,
  Logger,
  Path,
  Record,
} from 'effect'
import { Etag, HttpPlatform, HttpRouter } from 'effect/http'
import { HttpApi, HttpApiBuilder, HttpApiGroup } from 'effect/http-api'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const migrationPath = fileURLToPath(
  new URL(
    '../../../../db/drizzle/0103_revoke_legacy_mcp_api_sessions.sql',
    import.meta.url
  )
)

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
    JWT_SECRET: 'legacy-mcp-sessions-integration-secret',
  })
)

const JwtLive = JWTServiceLive.pipe(Layer.provide(ConfigLive))

const ServicesLive = Layer.mergeAll(
  RefreshTokenRepositoryLive,
  UserRepositoryLive,
  RateLimiterServiceLive,
  JwtLive,
  Logger.layer([])
).pipe(Layer.provideMerge(DrizzleLive), Layer.provide(ConfigLive))

const PlatformLive = Layer.mergeAll(
  Path.layer,
  Etag.layer,
  HttpPlatform.layer
).pipe(Layer.provideMerge(FileSystem.layerNoop({})))

const issueToken = () =>
  Effect.runPromise(
    JWTService.use((jwt) =>
      Effect.gen(function* () {
        const token = yield* jwt.generateRefreshToken
        return { token, hash: yield* jwt.hashRefreshToken(token) }
      })
    ).pipe(Effect.provide(JwtLive))
  )

describe.skipIf(!process.env.DATABASE_URL_TEST)(
  '0103 revokes the legacy MCP API sessions - Integration',
  () => {
    let pool: pg.Pool
    let db: ReturnType<typeof drizzle<typeof schema>>
    let web: {
      readonly handler: (request: Request) => Promise<Response>
      readonly dispose: () => Promise<void>
    }
    const userIds: string[] = []
    const clientId = `legacy-mcp-${crypto.randomUUID()}`

    const migrate = async () => {
      const migration = await readFile(migrationPath, 'utf8')
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        await client.query(migration)
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        client.release()
      }
    }

    const user = async () => {
      const [row] = await db
        .insert(schema.users)
        .values({
          email: `legacy-mcp-${crypto.randomUUID()}@example.com`,
          emailVerified: true,
        })
        .returning({ id: schema.users.id })
      if (!row) throw new Error('user insert returned nothing')
      userIds.push(row.id)
      return row.id
    }

    const storedToken = async (userId: string, scopes: string[] | null) => {
      const issued = await issueToken()
      await db.insert(schema.refreshTokens).values({
        userId,
        tokenHash: issued.hash,
        expiresAt: sql`now() + interval '30 days'`,
        scopes,
      })
      return issued
    }

    const legacySession = (userId: string, token: string) =>
      db.insert(schema.oauthUserApiCredentials).values({
        userId,
        apiJwt: 'legacy.api.jwt',
        apiRefreshToken: token,
      })

    const connectionSession = (userId: string, token: string) =>
      db.insert(schema.oauthConnectionApiCredentials).values({
        userId,
        clientId,
        apiJwt: 'connection.api.jwt',
        apiRefreshToken: token,
      })

    const storedRows = async (hashes: ReadonlyArray<string>) =>
      Record.fromEntries(
        Array.map(
          await db
            .select({
              hash: schema.refreshTokens.tokenHash,
              revokedAt: schema.refreshTokens.revokedAt,
            })
            .from(schema.refreshTokens)
            .where(inArray(schema.refreshTokens.tokenHash, [...hashes])),
          (row) => [row.hash, { revoked: row.revokedAt !== null }] as const
        )
      )

    const refreshStatus = async (token: string) =>
      (
        await web.handler(
          new Request('http://lily.test/auth/refresh', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ refreshToken: token }),
          })
        )
      ).status

    beforeAll(async () => {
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
      await db
        .insert(schema.oauthClients)
        .values({ clientId, redirectUris: ['https://client.test/callback'] })
    })

    afterAll(async () => {
      await web.dispose()
      await db
        .delete(schema.oauthClients)
        .where(eq(schema.oauthClients.clientId, clientId))
      if (userIds.length > 0) {
        await db.delete(schema.users).where(inArray(schema.users.id, userIds))
      }
      await pool.end()
    })

    it('ends the legacy session and keeps every other session of the user', async () => {
      const connected = await user()
      const legacy = await storedToken(connected, null)
      const connection = await storedToken(connected, ['plants:read'])
      const app = await storedToken(connected, null)
      await legacySession(connected, legacy.token)
      await connectionSession(connected, connection.token)

      const migrated = await user()
      const carried = await storedToken(migrated, ['plants:read'])
      await legacySession(migrated, carried.token)
      await connectionSession(migrated, carried.token)

      const hashes = [legacy.hash, connection.hash, app.hash, carried.hash]
      expect(await storedRows(hashes)).toEqual({
        [legacy.hash]: { revoked: false },
        [connection.hash]: { revoked: false },
        [app.hash]: { revoked: false },
        [carried.hash]: { revoked: false },
      })

      await migrate()

      expect({
        rows: await storedRows(hashes),
        legacyTable: await db.select().from(schema.oauthUserApiCredentials),
        refresh: {
          legacy: await refreshStatus(legacy.token),
          connection: await refreshStatus(connection.token),
          app: await refreshStatus(app.token),
          carried: await refreshStatus(carried.token),
        },
      }).toEqual({
        rows: {
          [connection.hash]: { revoked: false },
          [app.hash]: { revoked: false },
          [carried.hash]: { revoked: false },
        },
        legacyTable: [],
        refresh: { legacy: 401, connection: 200, app: 200, carried: 200 },
      })
    })
  }
)
