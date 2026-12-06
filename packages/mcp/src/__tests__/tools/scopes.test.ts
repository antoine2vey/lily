import { accountApi } from '@lily/mcp/__tests__/mocks/account'
import {
  callTool as callThroughTools,
  connectionWith,
} from '@lily/mcp/__tests__/mocks/call-tool'
import type { IApiClient } from '@lily/mcp/api-client'
import type { Connection } from '@lily/mcp/auth/resolve-user'
import { API_PREFIX, ExternalServiceError } from '@lily/shared'
import { SCOPES_SUPPORTED, type Scope } from '@lily/shared/auth'
import { Array, Effect, Option } from 'effect'
import { describe, expect, it } from 'vitest'

const PLANT_ID = '3f2b8c1e-5d4a-4b7e-9c0d-1a2b3c4d5e6f'

const INTERNAL_URL = `http://api-withlily.railway.internal:3000${API_PREFIX}/plants/someone-elses`

const NEEDS_WRITE =
  'The care_plant tool needs the plants:write scope, which this connection was not granted. Reconnect Lily to grant it.'

const callTool = (
  name: string,
  args: Record<string, unknown>,
  connection: Option.Option<Connection['Service']>
) =>
  callThroughTools(name, args, connection, {
    getPlant: (plantId) =>
      Effect.fail(
        new ExternalServiceError({
          service: 'lily-api',
          method: 'GET',
          url: INTERNAL_URL,
          statusCode: 403,
          message: `StatusCode: non 2xx status code (403 GET ${INTERNAL_URL.replace('someone-elses', plantId)})`,
        })
      ),
  })

describe('tool scopes', () => {
  it('runs a read tool for a connection granted plants:read', async () => {
    const result = await callTool(
      'list_plants',
      {},
      connectionWith(['plants:read'])
    )

    expect(result.isError).toBe(false)
  })

  it('refuses a write tool for a read-only connection in a sentence the model can read', async () => {
    const result = await callTool(
      'care_plant',
      { plantId: PLANT_ID, type: 'watering' },
      connectionWith(['plants:read'])
    )

    expect(result).toEqual({ isError: true, text: NEEDS_WRITE })
  })

  it('names the missing scope before it reads the arguments', async () => {
    const result = await callTool(
      'care_plant',
      { plantId: 'not-a-uuid', type: 'singing' },
      connectionWith(['plants:read'])
    )

    expect(result.text).toBe(NEEDS_WRITE)
  })

  it('refuses every tool for a connection with no scopes', async () => {
    const result = await callTool('list_plants', {}, connectionWith([]))

    expect(result).toEqual({
      isError: true,
      text: 'The list_plants tool needs the plants:read scope, which this connection was not granted. Reconnect Lily to grant it.',
    })
  })

  it('refuses a call that did not pass the endpoint guard', async () => {
    const result = await callTool('list_plants', {}, Option.none())

    expect(result).toEqual({ isError: true, text: 'Authentication required.' })
  })
})

const V1_READS: ReadonlyArray<
  readonly [string, Record<string, unknown>, Scope]
> = [
  ['list_rooms', {}, 'plants:read'],
  ['get_care_history', { plantId: PLANT_ID }, 'plants:read'],
  ['search_plant_catalog', { query: 'monstera' }, 'plants:read'],
  ['get_vacation', {}, 'account:read'],
  ['get_account', {}, 'account:read'],
]

describe('v1 read tool scopes', () => {
  it.each(V1_READS)(
    'runs %s for a connection that holds only its scope',
    async (name, args, scope) => {
      const result = await callThroughTools(
        name,
        args,
        connectionWith([scope]),
        accountApi()
      )

      expect(result.isError).toBe(false)
    }
  )

  it.each(V1_READS)(
    'refuses %s for a connection that holds every other scope',
    async (name, args, scope) => {
      const result = await callThroughTools(
        name,
        args,
        connectionWith(Array.filter(SCOPES_SUPPORTED, (s) => s !== scope)),
        accountApi()
      )

      expect(result).toEqual({
        isError: true,
        text: `The ${name} tool needs the ${scope} scope, which this connection was not granted. Reconnect Lily to grant it.`,
      })
    }
  )
})

describe('tool API failures', () => {
  it('reports a 403 from the API without the internal URL', async () => {
    const result = await callTool(
      'get_plant_details',
      { plantId: PLANT_ID },
      connectionWith(['plants:read'])
    )

    expect(result.isError).toBe(true)
    expect(result.text).toBe('Not found, or not one of your plants.')
    expect(result.text).not.toContain('railway.internal')
  })

  const notFound = Effect.fail(
    new ExternalServiceError({
      service: 'lily-api',
      method: 'GET',
      url: INTERNAL_URL,
      statusCode: 404,
      message: `StatusCode: non 2xx status code (404 GET ${INTERNAL_URL})`,
    })
  )

  it.each<
    readonly [
      string,
      Record<string, unknown>,
      Scope,
      Partial<IApiClient>,
      string,
    ]
  >([
    [
      'list_rooms',
      {},
      'plants:read',
      { getRooms: notFound },
      'Lily could not find your rooms.',
    ],
    [
      'search_plant_catalog',
      { query: 'fern' },
      'plants:read',
      { searchPlantCatalog: () => notFound },
      'Lily could not find the plant catalog.',
    ],
    [
      'get_vacation',
      {},
      'account:read',
      { getVacation: notFound },
      'Lily could not find your vacation.',
    ],
    [
      'get_account',
      {},
      'account:read',
      { ...accountApi(), getSubscription: notFound },
      'Lily could not find your account.',
    ],
    [
      'get_care_history',
      { plantId: PLANT_ID },
      'plants:read',
      { getCareLogs: () => notFound },
      'Not found, or not one of your plants.',
    ],
    [
      'get_care_history',
      {},
      'plants:read',
      { getRecentActivities: () => notFound },
      'Lily could not find your recent care.',
    ],
  ])(
    'answers a 404 under %s with what it looked for',
    async (name, args, scope, api, text) => {
      const result = await callThroughTools(
        name,
        args,
        connectionWith([scope]),
        api
      )

      expect(result).toEqual({ isError: true, text })
    }
  )
})
