import {
  FREE_TIER,
  profile,
  settings,
  subscription,
} from '@lily/mcp/__tests__/mocks/account'
import { makePlant } from '@lily/mcp/__tests__/mocks/plant'
import { ApiClient, ApiClientLive, CurrentJwt } from '@lily/mcp/api-client'
import {
  API_PREFIX,
  ExternalServiceError,
  Rating,
  SubscriptionInfo,
} from '@lily/shared'
import { UserProfile } from '@lily/shared/auth'
import { Plant } from '@lily/shared/plant'
import { UserSettings } from '@lily/shared/user'
import { ConfigProvider, Effect, Layer, Schema } from 'effect'
import { FetchHttpClient } from 'effect/http'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const requests: Request[] = []

const endpointBody = (request: Request): unknown =>
  request.method === 'POST'
    ? Schema.encodeSync(Schema.toCodecJson(Plant))(makePlant())
    : {
        items: [],
        total: 0,
        page: 1,
        limit: 20,
        hasMore: false,
        overdue: [],
        today: [],
        upcoming: [],
        completedToday: 0,
        windowDays: [],
      }

let responseBody = endpointBody

beforeEach(() => {
  requests.length = 0
  responseBody = endpointBody
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init)
      requests.push(request)
      return Promise.resolve(Response.json(responseBody(request)))
    })
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const run = <A, E>(
  call: (api: typeof ApiClient.Service) => Effect.Effect<A, E, CurrentJwt>
) =>
  Effect.gen(function* () {
    return yield* call(yield* ApiClient)
  }).pipe(
    Effect.provideService(CurrentJwt, 'jwt'),
    Effect.provide(
      ApiClientLive.pipe(
        Layer.provide(FetchHttpClient.layer),
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              API_BASE_URL: 'http://api.test',
              SERVICE_TOKEN_SECRET: 'secret',
            })
          )
        )
      )
    ),
    Effect.runPromise
  )

const sentQuery = () =>
  Object.fromEntries(new URL(requests[0]?.url ?? 'http://none').searchParams)

describe('MCP API client plant scope', () => {
  it('asks GET /plants for delegated and Canopy plants on every call', async () => {
    await run((api) => api.listPlants({ filter: 'overdue', limit: '100' }))

    expect(sentQuery()).toEqual({
      includeCaretaking: 'true',
      includeCanopy: 'true',
      filter: 'overdue',
      limit: '100',
    })
  })

  it('asks GET /care-tasks for Canopy tasks', async () => {
    await run((api) => api.getCareTasks)

    expect(new URL(requests[0]?.url ?? '').pathname).toBe(
      `${API_PREFIX}/care-tasks`
    )
    expect(sentQuery()).toEqual({ includeCanopy: 'true' })
  })

  it('sends the plant owner in the POST /plants body', async () => {
    await run((api) =>
      api.createPlant({
        name: 'Fern',
        wateringFrequencyDays: 7,
        luxNeeded: 2000,
        petToxicityRating: Rating.make(100),
        owner: 'canopy',
      })
    )

    expect(requests[0]?.method).toBe('POST')
    expect(new URL(requests[0]?.url ?? '').pathname).toBe(
      `${API_PREFIX}/plants`
    )
    expect(await requests[0]?.json()).toMatchObject({ owner: 'canopy' })
  })
})

describe('MCP API client response decoding', () => {
  it('fails with ExternalServiceError when the API body does not match the endpoint schema', async () => {
    responseBody = () => ({ overdue: 'nope' })

    const error = await run((api) => api.getCareTasks.pipe(Effect.flip))

    expect(error).toBeInstanceOf(ExternalServiceError)
    expect(error.url).toBe(
      `http://api.test${API_PREFIX}/care-tasks?includeCanopy=true`
    )
  })
})

describe('MCP API client plant id path segment', () => {
  const traversal = '../canopies/me/leave#'
  const plantId = '3f2b8c1e-5d4a-4b7e-9c0d-1a2b3c4d5e6f'

  const calls: ReadonlyArray<
    readonly [
      string,
      (
        api: typeof ApiClient.Service
      ) => Effect.Effect<unknown, unknown, CurrentJwt>,
    ]
  > = [
    ['getPlant', (api: typeof ApiClient.Service) => api.getPlant(traversal)],
    [
      'getCareLogs',
      (api: typeof ApiClient.Service) => api.getCareLogs(traversal),
    ],
    [
      'carePlant',
      (api: typeof ApiClient.Service) =>
        api.carePlant(traversal, { careType: 'watering' }),
    ],
  ]

  it.each(calls)(
    '%s keeps a traversal id inside /api/v1/plants/',
    async (_name, call) => {
      await run((api) => Effect.exit(call(api)))

      const { pathname } = new URL(requests[0]?.url ?? '')
      expect(pathname.startsWith(`${API_PREFIX}/plants/`)).toBe(true)
      expect(pathname).not.toContain('/canopies/')
    }
  )

  it('carePlant posts a valid id to /api/v1/plants/<id>/care', async () => {
    await run((api) => api.carePlant(plantId, { careType: 'watering' }))

    expect(new URL(requests[0]?.url ?? '').pathname).toBe(
      `${API_PREFIX}/plants/${plantId}/care`
    )
  })
})

describe('MCP API client v1 reads', () => {
  const bodyByPath: Record<string, unknown> = {
    [`${API_PREFIX}/rooms`]: [],
    [`${API_PREFIX}/care-logs/recent`]: { items: [] },
    [`${API_PREFIX}/plant-catalog`]: [],
    [`${API_PREFIX}/vacation`]: {
      status: 'none',
      startDate: null,
      endDate: null,
    },
    [`${API_PREFIX}/users/settings`]: Schema.encodeSync(
      Schema.toCodecJson(UserSettings)
    )(settings()),
    [`${API_PREFIX}/auth/me`]: Schema.encodeSync(
      Schema.toCodecJson(UserProfile)
    )(profile()),
    [`${API_PREFIX}/subscriptions/current`]: Schema.encodeSync(
      Schema.toCodecJson(SubscriptionInfo)
    )(subscription(FREE_TIER)),
  }

  beforeEach(() => {
    responseBody = (request) => bodyByPath[new URL(request.url).pathname]
  })

  const reads: ReadonlyArray<
    readonly [
      string,
      (
        api: typeof ApiClient.Service
      ) => Effect.Effect<unknown, ExternalServiceError, CurrentJwt>,
      string,
      Record<string, string>,
    ]
  > = [
    ['getRooms', (api) => api.getRooms, '/rooms', { includeCanopy: 'true' }],
    [
      'getRecentActivities',
      (api) => api.getRecentActivities({ limit: '7' }),
      '/care-logs/recent',
      { limit: '7' },
    ],
    [
      'searchPlantCatalog',
      (api) => api.searchPlantCatalog('snake plant & co'),
      '/plant-catalog',
      { q: 'snake plant & co' },
    ],
    ['getVacation', (api) => api.getVacation, '/vacation', {}],
    ['getUserSettings', (api) => api.getUserSettings, '/users/settings', {}],
    ['getCurrentUser', (api) => api.getCurrentUser, '/auth/me', {}],
    [
      'getSubscription',
      (api) => api.getSubscription,
      '/subscriptions/current',
      {},
    ],
  ]

  it.each(reads)(
    '%s sends its GET with the user JWT',
    async (_name, call, path, query) => {
      await run(call)

      expect(requests[0]?.method).toBe('GET')
      expect(new URL(requests[0]?.url ?? '').pathname).toBe(
        `${API_PREFIX}${path}`
      )
      expect(sentQuery()).toEqual(query)
      expect(requests[0]?.headers.get('authorization')).toBe('Bearer jwt')
    }
  )
})
