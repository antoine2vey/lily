import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import { ClientMetadata } from '@lily/mcp/auth/client-metadata'
import { OAuthRepository } from '@lily/mcp/auth/oauth-repository'
import { OAuthRoutes } from '@lily/mcp/auth/oauth-routes'
import { OAuthService, OAuthServiceLive } from '@lily/mcp/auth/oauth-service'
import { OpenApiRoute } from '@lily/mcp/openapi'
import { RATE_LIMITED_ROUTES } from '@lily/mcp/rate-limit'
import { ToolsLayer } from '@lily/mcp/tools/handlers'
import { SCOPE_DESCRIPTIONS } from '@lily/shared/auth'
import { Validator } from '@seriousme/openapi-schema-validator'
import Ajv2020 from 'ajv/dist/2020'
import {
  Array,
  ConfigProvider,
  Effect,
  Layer,
  Record,
  String as Str,
} from 'effect'
import { McpServer } from 'effect/ai'
import { HttpRouter } from 'effect/http'
import { afterAll, describe, expect, it } from 'vitest'

const SERVER_URL = 'https://mcp.example.test'

const { handler, dispose } = HttpRouter.toWebHandler(
  Layer.mergeAll(OAuthRoutes, OpenApiRoute).pipe(
    Layer.provideMerge(
      OAuthServiceLive.pipe(
        Layer.provide(Layer.mock(ClientMetadata)({})),
        Layer.provideMerge(Layer.mock(OAuthRepository)({}))
      )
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

  it('declares all seven scopes in the oauth2 scheme, with the shared descriptions', async () => {
    const { components } = await getJson('/openapi.json')
    const { scopes } = components.securitySchemes.oauth2.flows.authorizationCode

    expect(Record.keys(scopes)).toEqual([
      'plants:read',
      'plants:write',
      'plants:delete',
      'photos:write',
      'knowledge:read',
      'account:read',
      'account:write',
    ])
    expect(scopes).toEqual(SCOPE_DESCRIPTIONS)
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
      list_rooms: 'plants:read',
      get_care_history: 'plants:read',
      search_plant_catalog: 'plants:read',
      get_vacation: 'account:read',
      get_account: 'account:read',
      update_plant: 'plants:write',
      create_room: 'plants:write',
      set_vacation: 'account:write',
      update_reminders: 'account:write',
      mark_plant_dead: 'plants:delete',
      undo_care_log: 'plants:delete',
      delete_plant: 'plants:delete',
      identify_plant: 'photos:write',
      set_plant_photo: 'photos:write',
    })
    expect(Record.keys(post['x-mcp-tool-scopes']).sort()).toEqual(
      (await registeredToolNames).sort()
    )
  })
})

interface Schema {
  readonly $ref?: string
  readonly type?: string
  readonly const?: unknown
  readonly properties?: Record<string, unknown>
  readonly required?: ReadonlyArray<string>
}

interface Operation {
  readonly operationId: string
  readonly description?: string
  readonly security?: ReadonlyArray<unknown>
  readonly responses: Record<string, Response>
}

interface Response {
  readonly $ref?: string
  readonly content?: Record<
    string,
    { readonly schema: Schema; readonly example?: unknown }
  >
}

const documentedOperations = async () => {
  const document = await getJson('/openapi.json')
  const paths: Record<string, Record<string, Operation>> = document.paths
  const schemas: Record<string, Schema> = document.components.schemas
  const sharedResponses: Record<string, Response> =
    document.components.responses
  const resolve = (schema: Schema): Schema =>
    schema.$ref === undefined
      ? schema
      : (schemas[schema.$ref.replace('#/components/schemas/', '')] ?? {})
  const resolveResponse = (response: Response): Response =>
    response.$ref === undefined
      ? response
      : (sharedResponses[
          response.$ref.replace('#/components/responses/', '')
        ] ?? {})
  const operations = Array.flatMap(Record.values(paths), Record.values)
  const responses = Array.flatMap(operations, (operation) =>
    Array.map(Record.toEntries(operation.responses), ([status, response]) => ({
      label: `${operation.operationId} ${status}`,
      status: Number(status),
      ...resolveResponse(response),
    }))
  )
  const bodies = Array.flatMap(responses, ({ label, content }) =>
    Array.map(Record.values(content ?? {}), (media) => ({ label, ...media }))
  )
  return {
    operations,
    responses,
    bodies,
    resolve,
    components: document.components,
  }
}

describe('the response schemas of /openapi.json', () => {
  it('give every operation a unique operationId and a description', async () => {
    const { operations } = await documentedOperations()
    const ids = Array.map(operations, (operation) => operation.operationId)

    expect(Array.dedupe(ids)).toEqual(ids)
    for (const operation of operations) {
      expect(operation.description, operation.operationId).toEqual(
        expect.stringMatching(/\S/)
      )
    }
  })

  it('give every error response a body', async () => {
    const { responses } = await documentedOperations()

    for (const { label, status, content } of responses) {
      if (status >= 400) {
        expect(Record.keys(content ?? {}), label).not.toEqual([])
      }
    }
  })

  it('type every documented response body', async () => {
    const { bodies, resolve } = await documentedOperations()

    for (const { label, schema } of bodies) {
      const typed = resolve(schema)
      expect(typed.type ?? typed.const, label).toBeDefined()
      if (typed.type === 'object') {
        expect(Record.keys(typed.properties ?? {}), label).not.toEqual([])
        expect(typed.required, label).toBeDefined()
      }
    }
  })

  it('document the RateLimit fields and a 429 on every rate-limited route', async () => {
    const { paths } = await getJson('/openapi.json')

    for (const route of RATE_LIMITED_ROUTES) {
      const { responses } = paths[route.path][Str.toLowerCase(route.method)]
      expect(Record.keys(responses), route.path).toContain('429')
      expect(Record.keys(responses['429'].headers), route.path).toEqual(
        expect.arrayContaining(['RateLimit', 'RateLimit-Policy', 'Retry-After'])
      )
    }
  })

  it('match each example', async () => {
    const { bodies, components } = await documentedOperations()
    const ajv = new Ajv2020({ strict: false, validateFormats: false })

    for (const { label, schema, example } of bodies) {
      if (example === undefined) continue
      const check = ajv.compile({ ...schema, components })
      expect(check(example), `${label}: ${ajv.errorsText(check.errors)}`).toBe(
        true
      )
    }
  })
})
