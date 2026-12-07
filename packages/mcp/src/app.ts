import { confirmHandler } from '@lily/mcp/auth/confirm'
import { consentHandler } from '@lily/mcp/auth/consent'
import { OAuthRoutes } from '@lily/mcp/auth/oauth-routes'
import { verifyHandler } from '@lily/mcp/auth/verify'
import { McpAllowedOrigins } from '@lily/mcp/config'
import { SERVER_INSTRUCTIONS } from '@lily/mcp/instructions'
import { MCP_PATH, MiddlewareLayer } from '@lily/mcp/middleware'
import { OpenApiRoute } from '@lily/mcp/openapi'
import {
  CareScheduleResourceLayer,
  PlantResourceLayer,
} from '@lily/mcp/resources/layers'
import { ToolsLayer } from '@lily/mcp/tools/handlers'
import { WidgetResourcesLayer } from '@lily/mcp/widgets/resources'
import { Effect, Layer } from 'effect'
import { McpProtocol, McpServer } from 'effect/ai'
import { HttpRouter, HttpServerResponse } from 'effect/http'

const AppRoutes = Layer.mergeAll(
  OAuthRoutes,
  OpenApiRoute,
  HttpRouter.add('GET', '/consent', consentHandler),
  HttpRouter.add('POST', '/confirm', confirmHandler),
  HttpRouter.add('GET', '/verify', verifyHandler),
  HttpRouter.add(
    'GET',
    '/health',
    HttpServerResponse.jsonUnsafe({ status: 'ok', service: 'lily-mcp' })
  )
)

const McpHttpLayer = Layer.unwrap(
  Effect.map(McpAllowedOrigins, (allowedOrigins) =>
    McpServer.layerHttp({
      name: 'lily-plant-care',
      version: '1.0.0',
      instructions: SERVER_INSTRUCTIONS,
      path: MCP_PATH,
      protocols: [
        McpProtocol.v2025_06_18,
        McpProtocol.v2025_03_26,
        McpProtocol.v2024_11_05,
      ],
      allowedOrigins,
    })
  )
)

/** Every route and middleware of the server, without its store, its API client and its HTTP server. */
export const AppLayer = Layer.mergeAll(
  ToolsLayer,
  PlantResourceLayer,
  CareScheduleResourceLayer,
  WidgetResourcesLayer,
  AppRoutes,
  MiddlewareLayer
).pipe(Layer.provideMerge(McpHttpLayer))
