import { BunHttpServer, BunRuntime } from '@effect/platform-bun'
import { AppLayer } from '@lily/mcp/app'
import { McpPort } from '@lily/mcp/config'
import { McpLive } from '@lily/mcp/layers'
import { Effect, Layer } from 'effect'
import { HttpRouter } from 'effect/http'

const ServerLayer = HttpRouter.serve(AppLayer, { disableLogger: true }).pipe(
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
