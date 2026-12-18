import { problemResponse } from '@lily/mcp/problem'
import { clientAddress } from '@lily/shared/services/http/client-ip'
import {
  Clock,
  DateTime,
  Duration,
  Effect,
  HashMap,
  Option,
  pipe,
  Record,
  Ref,
} from 'effect'
import {
  FindMyWay,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from 'effect/http'

export interface RateLimitPolicy {
  readonly name: string
  readonly quota: number
  readonly windowSeconds: number
  readonly counter: 'memory' | 'database'
}

export const RATE_LIMIT_POLICIES = {
  discovery: {
    name: 'discovery',
    quota: 120,
    windowSeconds: 60,
    counter: 'memory',
  },
  // ChatGPT and Claude register from a few shared egress addresses, so one
  // address carries every user of one host who connects in that hour.
  registration: {
    name: 'oauth-register',
    quota: 300,
    windowSeconds: 3600,
    counter: 'database',
  },
  // Counts only the fetches a cache miss starts, so a client whose document
  // is cached is never limited.
  documentFetch: {
    name: 'client-metadata-fetch',
    quota: 30,
    windowSeconds: 3600,
    counter: 'database',
  },
} as const satisfies Record<string, RateLimitPolicy>

export type RateLimitPolicyName = keyof typeof RATE_LIMIT_POLICIES

export const RATE_LIMITED_ROUTES = [
  {
    method: 'GET',
    path: '/openapi.json',
    policy: 'discovery',
    servedBy: 'router',
  },
  {
    method: 'GET',
    path: '/mcp/server-card',
    policy: 'discovery',
    servedBy: 'server card',
  },
  {
    method: 'GET',
    path: '/.well-known/oauth-protected-resource',
    policy: 'discovery',
    servedBy: 'router',
  },
  {
    method: 'GET',
    path: '/.well-known/oauth-protected-resource/mcp',
    policy: 'discovery',
    servedBy: 'router',
  },
  {
    method: 'GET',
    path: '/.well-known/oauth-authorization-server',
    policy: 'discovery',
    servedBy: 'router',
  },
  {
    method: 'GET',
    path: '/.well-known/mcp.json',
    policy: 'discovery',
    servedBy: 'router',
  },
  {
    method: 'POST',
    path: '/oauth/register',
    policy: 'registration',
    servedBy: 'router',
  },
] as const satisfies ReadonlyArray<{
  readonly method: string
  readonly path: string
  readonly policy: RateLimitPolicyName
  readonly servedBy: 'router' | 'server card'
}>

export const RATE_LIMIT_HEADER_NAMES = [
  'RateLimit',
  'RateLimit-Policy',
  'Retry-After',
] as const

const warnNoAddress = Record.map(RATE_LIMIT_POLICIES, (policy) =>
  Effect.runSync(
    Effect.cached(
      Effect.logWarning(
        `${policy.name} got no client address (x-real-ip), so requests with none are not counted`
      )
    )
  )
)

/**
 * A request that names no client address is not counted, since one key shared
 * by all of them would let one caller lock the others out.
 */
export const countByAddress = <A, E, R>(
  name: RateLimitPolicyName,
  request: HttpServerRequest.HttpServerRequest,
  count: (key: string) => Effect.Effect<A, E, R>
): Effect.Effect<Option.Option<A>, E, R> =>
  Option.match(
    clientAddress({
      'x-real-ip': request.headers['x-real-ip'],
      'cf-connecting-ip': request.headers['cf-connecting-ip'],
    }),
    {
      onNone: () => Effect.as(warnNoAddress[name], Option.none()),
      onSome: (address) =>
        Effect.asSome(count(`${RATE_LIMIT_POLICIES[name].name}:${address}`)),
    }
  )

export const rateLimitOutcome = (
  policy: RateLimitPolicy,
  count: number,
  effectiveWindowSeconds: number
) => {
  const exceeded = count > policy.quota
  const headers: Record<string, string> = {
    'RateLimit-Policy': `"${policy.name}";q=${policy.quota};w=${policy.windowSeconds}`,
    RateLimit: `"${policy.name}";a=${Math.max(0, policy.quota - count)};w=${effectiveWindowSeconds}`,
  }
  return {
    exceeded,
    headers: exceeded
      ? { ...headers, 'Retry-After': `${effectiveWindowSeconds}` }
      : headers,
  }
}

/** The outcome of one attempt counted in the `rate_limits` table. */
export const databaseRateLimitOutcome = (
  policy: RateLimitPolicy,
  { count, windowStart }: { count: number; windowStart: DateTime.Utc },
  now: DateTime.Utc
) =>
  rateLimitOutcome(
    policy,
    count,
    Math.max(
      1,
      Math.ceil(
        policy.windowSeconds -
          Duration.toSeconds(DateTime.distance(windowStart, now))
      )
    )
  )

interface FixedWindow {
  readonly index: number
  readonly counts: HashMap.HashMap<string, number>
}

const MAX_COUNTED_ADDRESSES = 10_000

const makeWindowCounter = (policy: RateLimitPolicy) =>
  Effect.map(
    Ref.make<FixedWindow>({ index: -1, counts: HashMap.empty() }),
    (state) => (key: string) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) => {
        const windowMillis = policy.windowSeconds * 1000
        const index = Math.floor(now / windowMillis)
        const effectiveWindowSeconds = Math.ceil(
          ((index + 1) * windowMillis - now) / 1000
        )
        return Ref.modify(state, (current) => {
          const counts =
            current.index === index ? current.counts : HashMap.empty()
          if (
            !HashMap.has(counts, key) &&
            HashMap.size(counts) >= MAX_COUNTED_ADDRESSES
          ) {
            return [Option.none(), { index, counts }]
          }
          const count = pipe(
            HashMap.get(counts, key),
            Option.getOrElse(() => 0),
            (n) => n + 1
          )
          return [
            Option.some(
              rateLimitOutcome(policy, count, effectiveWindowSeconds)
            ),
            { index, counts: HashMap.set(counts, key, count) },
          ]
        })
      })
  )

// Matches a request the way HttpRouter does, so a path the router serves under another
// spelling (a trailing slash, another case, a percent-encoded letter) is counted too.
const makeRouteMatcher = Effect.gen(function* () {
  const matcher = FindMyWay.make<true>(yield* HttpRouter.RouterConfig)
  for (const route of RATE_LIMITED_ROUTES) {
    if (
      route.servedBy === 'router' &&
      RATE_LIMIT_POLICIES[route.policy].counter === 'memory'
    ) {
      matcher.on(route.method, route.path, true)
    }
  }
  return (request: HttpServerRequest.HttpServerRequest) =>
    matcher.find(request.method, request.url) !== undefined ||
    (request.method === 'HEAD' &&
      matcher.find('GET', request.url) !== undefined)
})

// The draft (section 5) asks servers to leave the fields off 3xx responses.
const isRedirection = (status: number) => status >= 300 && status < 400

export const makeDiscoveryRateLimit = (serverUrl: string) =>
  Effect.gen(function* () {
    const count = yield* makeWindowCounter(RATE_LIMIT_POLICIES.discovery)
    const isRouted = yield* makeRouteMatcher
    const limit = <E, R>(
      app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
    ) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const counted = Option.flatten(
          yield* countByAddress('discovery', request, count)
        )
        if (Option.isNone(counted)) {
          return yield* app
        }
        const { exceeded, headers } = counted.value
        if (exceeded) {
          return problemResponse(serverUrl, 'too_many_requests', headers)
        }
        const response = yield* app
        return isRedirection(response.status)
          ? response
          : HttpServerResponse.setHeaders(response, headers)
      })
    return {
      limit,
      limitRoutes: <E, R>(
        app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
      ) =>
        Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) =>
          isRouted(request) ? limit(app) : app
        ),
    }
  })
