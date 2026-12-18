import { WidgetUri } from '@lily/mcp/widgets/constants'
import type { Scope } from '@lily/shared/auth'
import { RESOURCE_ACCESS } from '@lily/shared/auth/tool-access'
import { Array, Context, Effect, Layer, Option, pipe, Record } from 'effect'
import { McpSchema, McpServer } from 'effect/ai'
import { FindMyWay } from 'effect/http'

interface FixedResource {
  readonly uri: string
  /** `null` for a resource every signed-in connection may read. */
  readonly scope: Scope | null
}

interface ResourceTemplate {
  readonly uriTemplate: string
  /** The template as a router path: a parameter is `:name`, and a literal colon is `::`. */
  readonly route: string
  readonly scope: Scope | null
}

/**
 * Every resource the server serves is in one of these two tables. The
 * endpoint guard reads the scope of a `resources/read` from them, and
 * `fixedResource` and `templateResource` register only what they name.
 */
export const FIXED_RESOURCES = {
  'care-schedule': {
    uri: 'care-schedule://today',
    scope: RESOURCE_ACCESS['care-schedule'].scope,
  },
  'plant-list-widget': { uri: WidgetUri.plantList, scope: null },
  'plant-details-widget': { uri: WidgetUri.plantDetails, scope: null },
  'care-tasks-widget': { uri: WidgetUri.careTasks, scope: null },
  'care-feedback-widget': { uri: WidgetUri.careFeedback, scope: null },
} as const satisfies Record<string, FixedResource>

export const RESOURCE_TEMPLATES = {
  plant: {
    uriTemplate: 'plant://{plantId}',
    route: 'plant:://:plantId',
    scope: RESOURCE_ACCESS.plant.scope,
  },
} as const satisfies Record<string, ResourceTemplate>

export type FixedResourceName = keyof typeof FIXED_RESOURCES
export type ResourceTemplateName = keyof typeof RESOURCE_TEMPLATES
export type ResourceName = FixedResourceName | ResourceTemplateName

type RouteParams = Readonly<Record<string, string | undefined>>

export interface ResourceRoute {
  readonly name: ResourceName
  readonly params: RouteParams
}

export const resourceScope = (name: ResourceName): Option.Option<Scope> =>
  Option.fromNullishOr(
    { ...FIXED_RESOURCES, ...RESOURCE_TEMPLATES }[name].scope
  )

// The options and the leading slash of `makeUriMatcher` in effect/ai
// McpServer, which gives each template its own router.
export const templateMatchers = Array.map(
  Record.toEntries<ResourceTemplateName, ResourceTemplate>(RESOURCE_TEMPLATES),
  ([name, { route }]) => {
    const matcher = FindMyWay.make<ResourceTemplateName>({
      ignoreTrailingSlash: true,
      ignoreDuplicateSlashes: true,
      caseSensitive: true,
    })
    matcher.on('GET', `/${route}`, name)
    return (uri: string): Option.Option<ResourceRoute> =>
      pipe(
        Option.fromNullishOr(matcher.find('GET', `/${uri}`)),
        Option.map(({ params }) => ({ name, params }))
      )
  }
)

const fixedRoute = (uri: string): Option.Option<ResourceRoute> =>
  pipe(
    Record.toEntries<FixedResourceName, FixedResource>(FIXED_RESOURCES),
    Array.findFirst(([, resource]) => resource.uri === uri),
    Option.map(([name]) => ({ name, params: {} }))
  )

const templateRoute = (uri: string): Option.Option<ResourceRoute> =>
  Array.findFirst(templateMatchers, (match) => match(uri))

/**
 * The resource a `resources/read` URI names, in the order the server looks
 * it up: a fixed URI by equality, then each template. The guard takes the
 * scope from the result, and a template serves only a URI that routes to it
 * here, so the two cannot disagree about a spelling.
 */
export const routeResource = (uri: string): Option.Option<ResourceRoute> =>
  pipe(
    fixedRoute(uri),
    Option.orElse(() => templateRoute(uri))
  )

interface Presentation {
  readonly name: string
  readonly description: string
  readonly mimeType: string
}

export const fixedResource = <E, R>(
  name: FixedResourceName,
  options: Presentation & {
    readonly content: Effect.Effect<McpSchema.ReadResourceResult | string, E, R>
  }
) => McpServer.resource({ uri: FIXED_RESOURCES[name].uri, ...options })

export const templateResource = <R>(
  name: ResourceTemplateName,
  options: Presentation & {
    readonly content: (
      params: RouteParams
    ) => Effect.Effect<string, McpSchema.InvalidParams, R>
  }
) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const server = yield* McpServer.McpServer
      const services = yield* Effect.context<R>()
      const { uriTemplate, route } = RESOURCE_TEMPLATES[name]
      const { content, ...presentation } = options
      yield* server.addResourceTemplate({
        template: new McpSchema.ResourceTemplate({
          uriTemplate,
          ...presentation,
        }),
        routerPath: route,
        completions: {},
        annotations: Context.empty(),
        handle: (uri) =>
          Effect.gen(function* () {
            const routed = yield* pipe(
              routeResource(uri),
              Option.filter((route) => route.name === name),
              Effect.fromOption,
              Effect.mapError(
                () =>
                  new McpSchema.InvalidParams({
                    message: `Resource '${uri}' not found`,
                  })
              )
            )
            const text = yield* content(routed.params)
            return { contents: [{ uri, text }] }
          }).pipe(Effect.provideContext(services)),
      })
    })
  )
