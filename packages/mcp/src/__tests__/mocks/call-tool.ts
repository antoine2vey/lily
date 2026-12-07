import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import type { ApiClient, IApiClient } from '@lily/mcp/api-client'
import { Connection } from '@lily/mcp/auth/resolve-user'
import { ToolsLayer } from '@lily/mcp/tools/handlers'
import type { Scope } from '@lily/shared/auth'
import { Array, Effect, Layer, Option, Result } from 'effect'
import { McpSchema, McpServer } from 'effect/ai'

/** A client with every client feature, so each tool is listed to it. */
export const EVERY_FEATURE_CLIENT = { name: 'openai-mcp', version: '1.0.0' }

/** A connection that passed the endpoint guard with these scopes. */
export const connectionWith = (scopes: readonly Scope[]) =>
  Option.some<Connection['Service']>({
    userId: 'user-1',
    scopes,
    usable: scopes,
    clientKind: 'standard',
    apiJwt: Option.some(Result.succeed('api-jwt')),
  })

/**
 * Calls a tool through the registered `ToolsLayer`, so the result is what the
 * client reads, `publicApiFailure` text and scope refusals included.
 */
export const callTool = (
  name: string,
  args: Record<string, unknown>,
  connection: Option.Option<Connection['Service']>,
  api: Partial<IApiClient> = {},
  environment: Layer.Layer<never> = Layer.empty,
  clientInfo: McpSchema.Implementation = EVERY_FEATURE_CLIENT
) =>
  callToolOn(
    createMockApiClient(api),
    name,
    args,
    connection,
    environment,
    clientInfo
  )

/**
 * `environment` replaces what the tools read besides the API, such as the
 * configuration or the file network. `clientInfo` is what the client sent at
 * `initialize`.
 */
export const callToolOn = <E>(
  apiClient: Layer.Layer<ApiClient, E>,
  name: string,
  args: Record<string, unknown>,
  connection: Option.Option<Connection['Service']>,
  environment: Layer.Layer<never> = Layer.empty,
  clientInfo: McpSchema.Implementation = EVERY_FEATURE_CLIENT
) =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer
    const result = yield* server.callTool({ name, arguments: args })
    return {
      isError: result.isError === true,
      text: Array.join(
        Array.map(result.content, (part) =>
          part.type === 'text' ? part.text : ''
        ),
        ''
      ),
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
        Layer.provide(apiClient),
        Layer.provideMerge(environment)
      )
    ),
    Effect.runPromise
  )
