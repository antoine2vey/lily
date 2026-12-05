import { BunHttpServer, BunRuntime } from '@effect/platform-bun'
import { confirmHandler } from '@lily/mcp/auth/confirm'
import { consentHandler } from '@lily/mcp/auth/consent'
import { OAuthRoutes } from '@lily/mcp/auth/oauth-routes'
import { verifyHandler } from '@lily/mcp/auth/verify'
import { McpAllowedOrigins, McpPort } from '@lily/mcp/config'
import { McpLive } from '@lily/mcp/layers'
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

const ServerLayer = HttpRouter.serve(
  Layer.mergeAll(
    ToolsLayer,
    PlantResourceLayer,
    CareScheduleResourceLayer,
    WidgetResourcesLayer,
    AppRoutes,
    MiddlewareLayer
  ).pipe(Layer.provideMerge(McpHttpLayer)),
  { disableLogger: true }
).pipe(
  Layer.provide(McpLive),
  Layer.provide(
    Layer.unwrap(
      Effect.map(McpPort, (port) =>
        BunHttpServer.layer({ port, hostname: '0.0.0.0', idleTimeout: 120 })
      )
    )
  )
)

BunRuntime.runMain(Layer.launch(ServerLayer))
