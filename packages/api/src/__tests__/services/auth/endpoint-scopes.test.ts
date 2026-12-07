import { mockCareLogs } from '@lily/api/__tests__/fixtures/care-logs'
import { mockAdminUser, mockUsers } from '@lily/api/__tests__/fixtures/users'
import {
  endpoints,
  placeholderApi,
  requestPath,
} from '@lily/api/__tests__/http/placeholder-api'
import { createMockCareLogRepository } from '@lily/api/__tests__/mocks/care-log.repository'
import { createMockEventBus } from '@lily/api/__tests__/mocks/event-bus'
import { createMockUserRepository } from '@lily/api/__tests__/mocks/user.repository'
import { Api } from '@lily/api/api'
import { AdminAuthBase } from '@lily/api/services/admin/middleware.impl'
import {
  ENDPOINT_SCOPES,
  scopesOpening,
} from '@lily/api/services/auth/endpoint-scopes'
import { AuthenticationBase } from '@lily/api/services/auth/middleware.impl'
import {
  Authentication,
  type EndpointScope,
} from '@lily/api/services/auth/middleware.types'
import { getCareLogs } from '@lily/api/services/care-logs/endpoints/get-care-logs'
import type { AppEvent } from '@lily/api/services/event-bus/types'
import { ServiceAuthenticationLive } from '@lily/api/services/internal/middleware.impl'
import {
  JWTService,
  JWTServiceLive,
  type SignAccessTokenInput,
} from '@lily/api/services/jwt/service'
import { API_PREFIX, PlantNotAuthorizedError } from '@lily/shared'
import { SCOPES_SUPPORTED, type Scope } from '@lily/shared/auth'
import {
  MCP_ENDPOINTS,
  RESOURCE_ACCESS,
  TOOL_ACCESS,
} from '@lily/shared/auth/tool-access'
import { failureOf } from '@lily/shared/testing'
import {
  Array,
  ConfigProvider,
  Effect,
  Layer,
  Option,
  Order,
  Predicate,
  pipe,
  Record,
  String,
} from 'effect'
import { FetchHttpClient } from 'effect/http'
import { HttpApiClient } from 'effect/http-api'
import * as jose from 'jose'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const JWT_SECRET = 'endpoint-scopes-test-secret'

const ConfigLive = ConfigProvider.layer(
  ConfigProvider.fromUnknown({
    JWT_SECRET,
    SERVICE_TOKEN_SECRET: 'endpoint-scopes-service-secret',
  })
)

const JwtLive = JWTServiceLive.pipe(Layer.provide(ConfigLive))

const MiddlewareLive = Layer.mergeAll(
  Layer.mergeAll(AuthenticationBase, AdminAuthBase).pipe(
    Layer.provide(JwtLive),
    Layer.provide(createMockUserRepository([...mockUsers, mockAdminUser]))
  ),
  ServiceAuthenticationLive.pipe(Layer.provide(ConfigLive))
)

const user = {
  userId: 'user-1',
  email: 'test@example.com',
  role: 'user',
  status: 'active',
} as const

const admin = {
  userId: 'admin-1',
  email: 'admin@example.com',
  role: 'admin',
  status: 'active',
} as const

const sign = (input: SignAccessTokenInput): Promise<string> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const jwt = yield* JWTService
      return yield* jwt.signAccessToken(input)
    }).pipe(Effect.provide(JwtLive))
  )

const scopedTokenFor = (
  who: typeof user | typeof admin,
  scopes: ReadonlyArray<Scope>
): Promise<string> =>
  Array.match(scopes, {
    onEmpty: () => Promise.reject(new Error('A scoped token names a scope')),
    onNonEmpty: (held) => sign({ ...who, scopes: Option.some(held) }),
  })

const tokenWithRawScopeClaim = (scope: unknown): Promise<string> =>
  new jose.SignJWT({
    sub: user.userId,
    email: user.email,
    role: user.role,
    status: user.status,
    scope,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setIssuer('lily-api')
    .setExpirationTime('15m')
    .sign(new TextEncoder().encode(JWT_SECRET))

type Row = {
  readonly name: string
  readonly group: string
  readonly method: string
  readonly path: string
  readonly scope: EndpointScope
  readonly opens: ReadonlyArray<Scope>
}

const rowNames = pipe(
  Record.toEntries(ENDPOINT_SCOPES),
  Array.flatMap(([group, rows]) =>
    Array.map(Record.keys(rows), (endpoint) => `${group}.${endpoint}`)
  )
)

const guarded = Array.filter(endpoints, ({ middleware }) =>
  Array.some(
    Array.fromIterable(middleware),
    (service) => service.key === Authentication.key
  )
)

const guardedNames = Array.map(
  guarded,
  ({ group, endpoint }) => `${group.identifier}.${endpoint.identifier}`
)

const rows: ReadonlyArray<Row> = Array.flatMap(
  guarded,
  ({ group, endpoint }): ReadonlyArray<Row> =>
    pipe(
      Record.get(ENDPOINT_SCOPES, group.identifier),
      Array.fromOption,
      Array.flatMap((groupRows) =>
        Array.fromOption(Record.get(groupRows, endpoint.identifier))
      ),
      Array.flatMap((row) => {
        const opens = scopesOpening(row)
        return Array.map(
          Array.match(opens, {
            onEmpty: (): ReadonlyArray<EndpointScope> => ['app-only'],
            onNonEmpty: (scopes): ReadonlyArray<EndpointScope> => scopes,
          }),
          (scope) => ({
            name: `${group.identifier}.${endpoint.identifier}`,
            group: group.identifier,
            method: endpoint.method,
            path: endpoint.path,
            scope,
            opens,
          })
        )
      })
    )
)

const scopedRows = Array.filter(
  rows,
  (row): row is Row & { readonly scope: Scope } => row.scope !== 'app-only'
)

const appOnlyRows = Array.filter(rows, (row) => row.scope === 'app-only')

const scopesOf = (names: ReadonlyArray<string>): ReadonlyArray<EndpointScope> =>
  pipe(
    rows,
    Array.filter((row) => Array.contains(names, row.name)),
    Array.map((row) => row.scope)
  )

describe('ENDPOINT_SCOPES', () => {
  it('has one row for each endpoint behind Authentication and no other row', () => {
    expect(Array.sort(rowNames, Order.String)).toEqual(
      Array.sort(guardedNames, Order.String)
    )
  })

  it.each([
    'aiChat',
    'deviceTokens',
    'activityPushTokens',
    'carePlans',
    'canopy',
    'delegations',
    'social',
  ])('gives no scope to any endpoint of the %s group', (group) => {
    const scopes = pipe(
      rows,
      Array.filter((row) => row.group === group),
      Array.map((row) => row.scope)
    )

    expect(scopes.length).toBeGreaterThan(0)
    expect(Array.dedupe(scopes)).toEqual(['app-only'])
  })

  it('holds a list of scopes only on the catalog row', () => {
    const lists = pipe(
      Record.toEntries(ENDPOINT_SCOPES),
      Array.flatMap(([group, groupRows]) =>
        pipe(
          Record.toEntries(groupRows),
          Array.filter(([, row]) => !Predicate.isString(row)),
          Array.map(([endpoint, row]) => [`${group}.${endpoint}`, row])
        )
      )
    )

    expect(lists).toEqual([
      ['plantCatalog.getPlantCatalog', ['plants:read', 'plants:write']],
    ])
  })

  it('gives no scope to account deletion or sign-out', () => {
    expect(scopesOf(['users.deleteAccount', 'auth.logout'])).toEqual([
      'app-only',
      'app-only',
    ])
  })

  it('gives a scope to a write only where a tool of the MCP server calls it', () => {
    const toolEndpoints = Array.flatMap(
      Record.values(TOOL_ACCESS),
      ({ endpoints }): ReadonlyArray<string> => endpoints
    )
    const scopedWritesNoToolCalls = pipe(
      scopedRows,
      Array.filter(
        (row) =>
          row.method !== 'GET' && !Array.contains(toolEndpoints, row.name)
      ),
      Array.map((row) => `${row.name}: ${row.scope}`)
    )

    expect(scopedWritesNoToolCalls).toEqual([])
  })
})

describe('TOOL_ACCESS and RESOURCE_ACCESS', () => {
  const toolCalls = Array.flatMap(
    [...Record.toEntries(TOOL_ACCESS), ...Record.toEntries(RESOURCE_ACCESS)],
    ([tool, { scope, endpoints }]) =>
      Array.map(endpoints, (endpoint) => ({ tool, endpoint, scope }))
  )

  const callers = Array.map(
    Array.dedupe(Array.map(toolCalls, ({ endpoint }) => endpoint)),
    (endpoint) => ({
      endpoint,
      scopes: pipe(
        toolCalls,
        Array.filter((call) => call.endpoint === endpoint),
        Array.map(({ scope }) => scope),
        Array.dedupe,
        Array.sort(Order.String)
      ),
    })
  )

  it.each(callers)(
    '$endpoint opens to exactly $scopes, the scopes of the tools that call it',
    ({ endpoint, scopes }) => {
      expect(Array.sort(scopesOf([endpoint]), Order.String)).toEqual(scopes)
    }
  )

  it.each(Record.toEntries(MCP_ENDPOINTS))('%s serves %s', (name, route) => {
    const served = pipe(
      rows,
      Array.filter((row) => row.name === name),
      Array.map(
        (row) => `${row.method} ${String.replace(API_PREFIX, '')(row.path)}`
      ),
      Array.dedupe
    )

    expect(served).toEqual([route])
  })
})

describe('scope enforcement on the wire', () => {
  let web: ReturnType<typeof placeholderApi>
  let appToken: string
  let everyScopeToken: string

  const call = async (
    row: Pick<Row, 'method' | 'path'>,
    token: string
  ): Promise<{
    readonly status: number
    readonly challenge: string | null
    readonly body: unknown
  }> => {
    const response = await web.handler(
      new Request(`http://localhost${requestPath(row.path)}`, {
        method: row.method,
        headers: { authorization: `Bearer ${token}` },
      })
    )
    return {
      status: response.status,
      challenge: response.headers.get('www-authenticate'),
      body: await response.json().catch(() => null),
    }
  }

  beforeAll(async () => {
    web = placeholderApi(MiddlewareLive, {
      'plants.getPlant': Effect.fail(new PlantNotAuthorizedError()),
    })
    appToken = await sign({ ...user, scopes: Option.none() })
    everyScopeToken = await scopedTokenFor(user, SCOPES_SUPPORTED)
  })

  afterAll(async () => {
    await web.dispose()
  })

  it.each(rows)(
    '$name ($method $path) lets the app token through',
    async (row) => {
      const { status, challenge } = await call(row, appToken)

      expect(status).not.toBe(401)
      expect(challenge).toBeNull()
    }
  )

  it.each(scopedRows)(
    '$name ($method $path) lets a token with only $scope through',
    async (row) => {
      const { status, challenge } = await call(
        row,
        await scopedTokenFor(user, [row.scope])
      )

      expect(status).not.toBe(401)
      expect(challenge).toBeNull()
    }
  )

  it.each(scopedRows)(
    '$name ($method $path) refuses a token with every scope that does not open it',
    async (row) => {
      const [first] = row.opens
      const result = await call(
        row,
        await scopedTokenFor(
          user,
          Array.filter(
            SCOPES_SUPPORTED,
            (scope) => !Array.contains(row.opens, scope)
          )
        )
      )

      expect(result).toMatchObject({
        status: 403,
        challenge: `Bearer error="insufficient_scope", scope="${first}"`,
        body: { _tag: 'InsufficientScopeError', required: first },
      })
    }
  )

  it.each(appOnlyRows)(
    '$name ($method $path) refuses a token with every scope',
    async (row) => {
      const result = await call(row, everyScopeToken)

      expect(result).toMatchObject({
        status: 403,
        challenge: 'Bearer error="insufficient_scope"',
        body: { _tag: 'InsufficientScopeError', required: 'app-only' },
      })
    }
  )

  it.each([
    ['a number', 42],
    ['null', null],
    ['a list', ['plants:read']],
    ['an empty string', ''],
    ['a name that is no scope', 'plants:read admin'],
    ['two spaces between names', 'plants:read  plants:write'],
  ])('answers 401 to a scope claim that is %s', async (_, claim) => {
    const result = await call(
      { method: 'GET', path: '/api/v1/plants' },
      await tokenWithRawScopeClaim(claim)
    )

    expect(result).toMatchObject({
      status: 401,
      body: { _tag: 'UnauthorizedError' },
    })
  })

  it('keeps an admin with a scoped token out of the admin endpoints', async () => {
    const adminRoute = { method: 'GET', path: '/api/v1/admin/users' }
    const scoped = await call(
      adminRoute,
      await scopedTokenFor(admin, ['plants:read', 'account:read'])
    )
    const app = await call(
      adminRoute,
      await sign({ ...admin, scopes: Option.none() })
    )

    expect(scoped).toMatchObject({
      status: 403,
      body: { _tag: 'ForbiddenError' },
    })
    expect([401, 403]).not.toContain(app.status)
  })

  describe('through the typed client the app uses', () => {
    const getPlantAs = (token: string) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const client = yield* HttpApiClient.make(Api, {
            baseUrl: 'http://localhost',
          })
          return yield* Effect.exit(
            client.plants.getPlant({
              params: { id: '3f2b8a1e-6c4d-4e7a-9b1f-2d5c8e7a6b90' },
            })
          )
        }).pipe(
          Effect.provide(FetchHttpClient.layer),
          Effect.provideService(FetchHttpClient.Fetch, ((
            input: RequestInfo | URL,
            init?: RequestInit
          ) => {
            const request = new Request(input, init)
            request.headers.set('authorization', `Bearer ${token}`)
            return web.handler(request)
          }) as typeof fetch)
        )
      )

    it("still decodes an endpoint's own 403", async () => {
      const exit = await getPlantAs(appToken)

      expect(failureOf(exit)).toMatchObject({ _tag: 'PlantNotAuthorizedError' })
    })

    it('decodes the scope refusal with the scope it asks for', async () => {
      const exit = await getPlantAs(
        await scopedTokenFor(user, ['knowledge:read'])
      )

      expect(failureOf(exit)).toMatchObject({
        _tag: 'InsufficientScopeError',
        required: 'plants:read',
      })
    })
  })
})

describe('a care history read on the wire', () => {
  const plantId = '6d1e9c2a-3b4f-4a5e-8c7d-0f1a2b3c4d5e'
  const published: AppEvent[] = []
  let web: ReturnType<typeof placeholderApi>

  beforeAll(() => {
    web = placeholderApi(MiddlewareLive, {
      'careLogs.getCareLogs': getCareLogs({ plantId }).pipe(
        Effect.provide(
          Layer.merge(
            createMockCareLogRepository(mockCareLogs),
            createMockEventBus({ publishedEvents: published })
          )
        )
      ),
    })
  })

  afterAll(async () => {
    await web.dispose()
  })

  const eventsOfARead = async (token: string) => {
    const before = published.length
    const response = await web.handler(
      new Request(`http://localhost${API_PREFIX}/plants/${plantId}/logs`, {
        headers: { authorization: `Bearer ${token}` },
      })
    )
    expect(response.status).toBe(200)
    return Array.drop(published, before)
  }

  it('counts a history view for an app token', async () => {
    expect(
      await eventsOfARead(await sign({ ...user, scopes: Option.none() }))
    ).toEqual([{ _tag: 'CareHistoryViewed', userId: user.userId }])
  })

  it('counts no history view for a connection token', async () => {
    expect(
      await eventsOfARead(await scopedTokenFor(user, ['plants:read']))
    ).toEqual([])
  })
})
