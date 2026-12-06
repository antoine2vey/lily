import { Api } from '@lily/api/api'
import type { AdminAuth } from '@lily/api/services/admin/middleware.types'
import type {
  Authentication,
  CurrentGrant,
  CurrentUser,
} from '@lily/api/services/auth/middleware.types'
import type { ServiceAuthentication } from '@lily/api/services/internal/middleware'
import {
  Array,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  pipe,
  Record,
  String,
} from 'effect'
import { Etag, HttpPlatform, HttpRouter } from 'effect/http'
import {
  HttpApi,
  HttpApiBuilder,
  type HttpApiEndpoint,
  type HttpApiGroup,
  type HttpApiMiddleware,
} from 'effect/http-api'

export type ReflectedEndpoint = {
  readonly group: HttpApiGroup.Top
  readonly endpoint: HttpApiEndpoint.Top
  readonly middleware: ReadonlySet<HttpApiMiddleware.AnyService>
}

const reflectEndpoints = (): ReadonlyArray<ReflectedEndpoint> => {
  let collected: ReadonlyArray<ReflectedEndpoint> = []
  HttpApi.reflect(Api, {
    onGroup: () => {},
    onEndpoint: ({ group, endpoint, middleware }) => {
      collected = Array.append(collected, { group, endpoint, middleware })
    },
  })
  return collected
}

/** Every endpoint of the live `Api`, with its group and its middleware. */
export const endpoints = reflectEndpoints()

const endpointsByGroup = Array.groupBy(
  endpoints,
  ({ group }) => group.identifier
)

const PlatformLive = Layer.mergeAll(
  Path.layer,
  Etag.layer,
  HttpPlatform.layer
).pipe(Layer.provideMerge(FileSystem.layerNoop({})))

type AnyHandlers = {
  readonly handle: (
    identifier: string,
    handler: () => Effect.Effect<unknown, unknown, Requester>
  ) => AnyHandlers
}

type ApiGroupServices = HttpApiGroup.ToService<
  'Api',
  (typeof Api.groups)[keyof typeof Api.groups]
>

const groupUntyped = HttpApiBuilder.group as unknown as (
  api: typeof Api,
  identifier: string,
  build: (handlers: AnyHandlers) => AnyHandlers
) => Layer.Layer<ApiGroupServices>

/** What the security middleware gives a handler. */
type Requester = CurrentUser | CurrentGrant

/** What an endpoint answers, by `<group>.<endpoint>`. */
type Outcomes = Readonly<
  Record<string, Effect.Effect<unknown, unknown, Requester>>
>

const placeholderGroup = (
  identifier: string,
  groupEndpoints: ReadonlyArray<ReflectedEndpoint>,
  outcomes: Outcomes
) =>
  groupUntyped(Api, identifier, (handlers) =>
    Array.reduce(groupEndpoints, handlers, (built, { endpoint }) =>
      built.handle(endpoint.identifier, () =>
        Option.getOrElse(
          Option.fromNullishOr(
            outcomes[`${identifier}.${endpoint.identifier}`]
          ),
          () =>
            Effect.die(new Error(`Unhandled endpoint: ${endpoint.identifier}`))
        )
      )
    )
  )

/**
 * The live `Api` behind the given security middleware, as a web handler.
 * An endpoint handler dies if reached, unless `outcomes` names what it
 * answers, which may read the user and the grant the middleware provides.
 * So a request the middleware lets through answers 400 or 500, never the
 * middleware's own status, unless `outcomes` answers it.
 */
export const placeholderApi = <E>(
  middleware: Layer.Layer<
    Authentication | AdminAuth | ServiceAuthentication,
    E
  >,
  outcomes: Outcomes = {}
) => {
  // Group identifiers are runtime strings, so the builder cannot type which
  // group each placeholder provides; the layer is asserted to provide all of
  // them while middleware and platform requirements stay checked.
  const apiLayer = HttpApiBuilder.layer(Api).pipe(
    Layer.provide(
      Array.reduce(
        Record.toEntries(endpointsByGroup),
        Layer.empty as Layer.Layer<ApiGroupServices>,
        (merged, [identifier, groupEndpoints]) =>
          Layer.merge(
            merged,
            placeholderGroup(identifier, groupEndpoints, outcomes)
          )
      )
    ),
    Layer.provide(middleware),
    Layer.provide(PlatformLive)
  )
  return HttpRouter.toWebHandler(apiLayer, { disableLogger: true })
}

/** The endpoint's path with `test-id` in place of each path parameter. */
export const requestPath = (path: string): string =>
  pipe(
    String.split(path, '/'),
    Array.map((segment) =>
      String.startsWith(':')(segment) ? 'test-id' : segment
    ),
    Array.join('/')
  )
