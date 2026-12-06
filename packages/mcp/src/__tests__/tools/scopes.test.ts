import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import { Connection } from '@lily/mcp/auth/resolve-user'
import { ToolsLayer } from '@lily/mcp/tools/handlers'
import { API_PREFIX, ExternalServiceError } from '@lily/shared'
import type { Scope } from '@lily/shared/auth'
import { Effect, Layer, Option, Result } from 'effect'
import { McpSchema, McpServer } from 'effect/ai'
import { describe, expect, it } from 'vitest'

const clientInfo = { name: 'scope-test', version: '1.0.0' }
const PLANT_ID = '3f2b8c1e-5d4a-4b7e-9c0d-1a2b3c4d5e6f'

const INTERNAL_URL = `http://api-withlily.railway.internal:3000${API_PREFIX}/plants/someone-elses`

const NEEDS_WRITE =
  'The care_plant tool needs the plants:write scope, which this connection was not granted. Reconnect Lily to grant it.'

const connectionWith = (scopes: readonly Scope[]) =>
  Option.some<Connection['Service']>({
    userId: 'user-1',
    scopes,
    usable: scopes,
    clientKind: 'standard',
    apiJwt: Option.some(Result.succeed('api-jwt')),
  })

const callTool = (
  name: string,
  args: Record<string, unknown>,
  connection: Option.Option<Connection['Service']>
) =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer
    const result = yield* server.callTool({ name, arguments: args })
    return {
      isError: result.isError === true,
      text: result.content
        .map((part) => (part.type === 'text' ? part.text : ''))
        .join(''),
    }
  }).pipe(
    (call) =>
      Option.match(connection, {
        onNone: () => call,
        onSome: (value) => Effect.provideService(call, Connection, value),
      }),
    Effect.provide(
      ToolsLayer.pipe(
        Layer.merge(
          Layer.mock(McpSchema.McpServerClient)({
            clientId: 1,
            protocolVersion: '2025-06-18',
            clientCapabilities: {},
            clientInfo,
            initializePayload: {
              protocolVersion: '2025-06-18',
              capabilities: {},
              clientInfo,
            },
          })
        ),
        Layer.provideMerge(McpServer.McpServer.layer),
        Layer.provide(
          createMockApiClient({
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
        )
      )
    ),
    Effect.runPromise
  )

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
})
