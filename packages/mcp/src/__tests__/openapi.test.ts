import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import { OAuthRepository } from '@lily/mcp/auth/oauth-repository'
import { OAuthRoutes } from '@lily/mcp/auth/oauth-routes'
import { OAuthService, OAuthServiceLive } from '@lily/mcp/auth/oauth-service'
import { SCOPES_SUPPORTED } from '@lily/mcp/auth/scopes'
import { OpenApiRoute } from '@lily/mcp/openapi'
import { ToolsLayer } from '@lily/mcp/tools/handlers'
import { Validator } from '@seriousme/openapi-schema-validator'
import { Array, ConfigProvider, Effect, Layer, Record } from 'effect'
import { McpServer } from 'effect/ai'
import { HttpRouter } from 'effect/http'
import { afterAll, describe, expect, it } from 'vitest'

const SERVER_URL = 'https://mcp.example.test'

const { handler, dispose } = HttpRouter.toWebHandler(
  Layer.mergeAll(OAuthRoutes, OpenApiRoute).pipe(
    Layer.provideMerge(
      OAuthServiceLive.pipe(Layer.provideMerge(Layer.mock(OAuthRepository)({})))
    ),
    Layer.provideMerge(createMockApiClient()),
    Layer.provideMerge(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({ MCP_SERVER_URL: SERVER_URL })
      )
    )
  ),
  { disableLogger: true }
)

afterAll(dispose)

const getJson = async (path: string) => {
  const response = await handler(new Request(`${SERVER_URL}${path}`))
  expect(response.status, path).toBe(200)
  return response.json()
}

const registeredToolNames = Effect.gen(function* () {
  const server = yield* McpServer.McpServer
  return Array.map(server.tools, ({ tool }) => tool.name)
}).pipe(
  Effect.provide(
    ToolsLayer.pipe(
      Layer.provideMerge(McpServer.McpServer.layer),
      Layer.provide(
        Layer.mergeAll(
          createMockApiClient(),
          Layer.mock(OAuthService)({}),
          Layer.mock(OAuthRepository)({})
        )
      )
    )
  ),
  Effect.runPromise
)

describe('GET /openapi.json', () => {
  it('answers 200 with a JSON document', async () => {
    const response = await handler(new Request(`${SERVER_URL}/openapi.json`))

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toMatch(/^application\/json\b/)
  })

  it('is a valid OpenAPI 3.1 document', async () => {
    const document = await getJson('/openapi.json')
    const validator = new Validator()

    const result = await validator.validate(document)

    expect(result.errors).toBeUndefined()
    expect(result.valid).toBe(true)
    expect(validator.version).toBe('3.1')
    expect(document.openapi).toMatch(/^3\.1\./)
  })

  it('serves the API from this server', async () => {
    const document = await getJson('/openapi.json')

    expect(document.servers).toEqual([{ url: SERVER_URL }])
  })

  it('declares every supported scope in the oauth2 scheme, with a description', async () => {
    const { components } = await getJson('/openapi.json')
    const { scopes } = components.securitySchemes.oauth2.flows.authorizationCode

    expect(Record.keys(scopes)).toEqual(SCOPES_SUPPORTED)
    for (const description of Record.values(scopes)) {
      expect(description).toEqual(expect.stringMatching(/\S/))
    }
  })

  it('names the endpoints that the authorization server metadata names', async () => {
    const metadata = await getJson('/.well-known/oauth-authorization-server')
    const { components } = await getJson('/openapi.json')
    const scheme = components.securitySchemes.oauth2

    expect(scheme.type).toBe('oauth2')
    expect(scheme.flows.authorizationCode).toMatchObject({
      authorizationUrl: metadata.authorization_endpoint,
      tokenUrl: metadata.token_endpoint,
      refreshUrl: metadata.token_endpoint,
    })
    expect(scheme.description).toContain(metadata.registration_endpoint)
  })

  it('requires the oauth2 scheme on the MCP endpoint and maps every registered tool to its scope', async () => {
    const { paths } = await getJson('/openapi.json')
    const post = paths['/mcp'].post

    expect(post.security).toEqual([{ oauth2: [] }])
    expect(post['x-mcp-tool-scopes']).toEqual({
      list_plants: 'plants:read',
      get_plant_details: 'plants:read',
      get_care_tasks: 'plants:read',
      get_overdue_plants: 'plants:read',
      care_plant: 'plants:write',
      create_plant: 'plants:write',
      ask_plant_question: 'knowledge:read',
    })
    expect(Record.keys(post['x-mcp-tool-scopes']).sort()).toEqual(
      (await registeredToolNames).sort()
    )
  })
})
