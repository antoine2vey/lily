import dns from 'node:dns/promises'
import https from 'node:https'
import net from 'node:net'
import { Readable } from 'node:stream'
import {
  Array,
  Cache,
  Config,
  Context,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  pipe,
  Schema,
  String,
} from 'effect'

const SCRIPT_SCHEMES = new Set(['javascript:', 'data:', 'vbscript:'])

// Custom schemes stay allowed: native MCP clients register `myapp://...`
export const RedirectUri = Schema.String.check(
  Schema.makeFilter(
    (uri) => URL.canParse(uri) && !SCRIPT_SCHEMES.has(new URL(uri).protocol),
    { message: 'Expected an absolute, non-script redirect URI' }
  )
).annotate({
  description: `An absolute URI whose scheme is not ${Array.join(Array.fromIterable(SCRIPT_SCHEMES), ' ')}`,
})

const MAX_CLIENT_ID_LENGTH = 2048

// The URL must equal its parsed form, so the URL Lily fetches is the
// client_id byte for byte, and a client_id with dot segments, an upper-case
// host or a default port is refused rather than rewritten. The length bound
// keeps the client_id within what the oauth_clients primary key can index.
const isClientMetadataUrl = (clientId: string) => {
  if (
    clientId.length > MAX_CLIENT_ID_LENGTH ||
    !URL.canParse(clientId) ||
    pipe(clientId, String.includes('#'))
  ) {
    return false
  }
  const url = new URL(clientId)
  return (
    url.href === clientId &&
    url.protocol === 'https:' &&
    url.username === '' &&
    url.password === '' &&
    url.pathname !== '/'
  )
}

/**
 * A client_id that is the URL of a client ID metadata document
 * (draft-ietf-oauth-client-id-metadata-document): https, a path other than
 * `/`, no userinfo, no fragment and at most 2048 characters.
 */
export const ClientMetadataUrl = Schema.String.check(
  Schema.makeFilter(isClientMetadataUrl, {
    message: 'Expected an https client metadata document URL',
  })
).pipe(Schema.brand('ClientMetadataUrl'))
export type ClientMetadataUrl = typeof ClientMetadataUrl.Type

/**
 * A client_id that is a URL names a document. Registration issues UUIDs,
 * which never parse as one.
 */
export const namesMetadataDocument = (clientId: string) =>
  URL.canParse(clientId)

const containing = (required: string) =>
  Schema.Array(Schema.String).check(
    Schema.makeFilter(Array.contains(required), {
      message: `Expected a list that contains ${required}`,
    })
  )

// The draft forbids a secret in the document. A grant or response type list
// must leave something Lily serves after filtering, and the only token
// endpoint authentication Lily runs is none.
const ClientMetadataDocument = Schema.Struct({
  client_id: Schema.String,
  redirect_uris: Schema.NonEmptyArray(RedirectUri),
  grant_types: Schema.optionalKey(containing('authorization_code')),
  response_types: Schema.optionalKey(containing('code')),
  token_endpoint_auth_method: Schema.optionalKey(Schema.Literal('none')),
  client_secret: Schema.optionalKey(Schema.Never),
  client_secret_expires_at: Schema.optionalKey(Schema.Never),
})
export type ClientMetadataDocument = typeof ClientMetadataDocument.Type

const decodeDocument = Schema.decodeUnknownEffect(
  Schema.fromJsonString(ClientMetadataDocument)
)

const NOT_FETCHED = 'The client metadata document could not be fetched'

// One description for every network failure, so a caller cannot tell a host
// that resolves to a private address from one that is down, closed or slow.
// The reason itself goes to the server log.
export const CLIENT_METADATA_REFUSALS = {
  url: 'The client_id is not a valid client metadata document URL',
  address: NOT_FETCHED,
  unreachable: NOT_FETCHED,
  status: NOT_FETCHED,
  timeout: NOT_FETCHED,
  too_large: 'The client metadata document is larger than 64 KB',
  invalid: 'The client metadata document is not valid client metadata',
  client_id:
    'The client_id in the client metadata document differs from its URL',
} as const

export class ClientMetadataError extends Schema.TaggedError<
  ClientMetadataError,
  { readonly brand: unique symbol }
>()('ClientMetadataError', {
  reason: Schema.Literals([
    'url',
    'address',
    'unreachable',
    'status',
    'timeout',
    'too_large',
    'invalid',
    'client_id',
  ]),
}) {}

const refuse = (reason: ClientMetadataError['reason']) =>
  new ClientMetadataError({ reason })

export interface ResolvedAddress {
  readonly address: string
  readonly family: 4 | 6
}

export interface DocumentResponse {
  readonly status: number
  readonly cacheControl: Option.Option<string>
  readonly body: ReadableStream<Uint8Array>
}

/**
 * The two network calls a document fetch makes. `get` connects to one of the
 * given addresses, never to a fresh lookup of the URL's host, and follows no
 * redirect. Tests replace this service, so they never reach the network.
 */
export class ClientMetadataNetwork extends Context.Service<
  ClientMetadataNetwork,
  {
    readonly lookup: (
      hostname: string
    ) => Effect.Effect<ReadonlyArray<ResolvedAddress>, ClientMetadataError>
    readonly get: (
      url: URL,
      addresses: Array.NonEmptyReadonlyArray<ResolvedAddress>
    ) => Effect.Effect<DocumentResponse, ClientMetadataError>
  }
>()('ClientMetadataNetwork') {}

// The brackets of an IPv6 literal are URL syntax, not part of the address.
const bareHostname = (url: URL) =>
  pipe(url.hostname, String.startsWith('['))
    ? url.hostname.slice(1, -1)
    : url.hostname

export const ClientMetadataNetworkLive = Layer.succeed(ClientMetadataNetwork, {
  lookup: (hostname) =>
    Effect.tryPromise({
      try: () => dns.lookup(hostname, { all: true, verbatim: true }),
      catch: () => refuse('unreachable'),
    }).pipe(
      Effect.map(
        Array.map(
          ({ address, family }): ResolvedAddress => ({
            address,
            family: family === 6 ? 6 : 4,
          })
        )
      )
    ),
  get: (url, addresses) =>
    Effect.callback<DocumentResponse, ClientMetadataError>((resume) => {
      // TLS still checks the certificate and SNI against the URL's host; only
      // the addresses come from the vetted lookup. With all of them, the
      // runtime falls back from an unreachable IPv6 address to IPv4.
      const request = https.request(
        {
          host: bareHostname(url),
          port: url.port === '' ? 443 : Number(url.port),
          path: `${url.pathname}${url.search}`,
          method: 'GET',
          headers: { accept: 'application/json' },
          agent: false,
          lookup: (_hostname, options, callback) =>
            options.all
              ? callback(null, Array.fromIterable(addresses))
              : callback(null, addresses[0].address, addresses[0].family),
        },
        (response) =>
          resume(
            Effect.succeed({
              status: response.statusCode ?? 0,
              cacheControl: Option.fromNullishOr(
                response.headers['cache-control']
              ),
              body: Readable.toWeb(response) as ReadableStream<Uint8Array>,
            })
          )
      )
      request.on('error', () => resume(Effect.fail(refuse('unreachable'))))
      request.end()
      return Effect.sync(() => request.destroy())
    }),
})

const subnets = (
  entries: ReadonlyArray<readonly [string, number, 'ipv4' | 'ipv6']>
) => {
  const list = new net.BlockList()
  for (const [network, prefix, type] of entries) {
    list.addSubnet(network, prefix, type)
  }
  return list
}

// RFC 6890 and the IANA special-purpose registries. IPv6 is refused outside
// 2000::/3, which also covers IPv4-mapped and NAT64 addresses, ULA and
// link-local.
const SPECIAL_PURPOSE = subnets([
  ['0.0.0.0', 8, 'ipv4'],
  ['10.0.0.0', 8, 'ipv4'],
  ['100.64.0.0', 10, 'ipv4'],
  ['127.0.0.0', 8, 'ipv4'],
  ['169.254.0.0', 16, 'ipv4'],
  ['172.16.0.0', 12, 'ipv4'],
  ['192.0.0.0', 24, 'ipv4'],
  ['192.0.2.0', 24, 'ipv4'],
  ['192.88.99.0', 24, 'ipv4'],
  ['192.168.0.0', 16, 'ipv4'],
  ['198.18.0.0', 15, 'ipv4'],
  ['198.51.100.0', 24, 'ipv4'],
  ['203.0.113.0', 24, 'ipv4'],
  ['224.0.0.0', 4, 'ipv4'],
  ['240.0.0.0', 4, 'ipv4'],
  ['2001::', 23, 'ipv6'],
  ['2001:db8::', 32, 'ipv6'],
  ['2002::', 16, 'ipv6'],
  ['3fff::', 20, 'ipv6'],
])
const GLOBAL_UNICAST_IPV6 = subnets([['2000::', 3, 'ipv6']])
const LOOPBACK = subnets([
  ['127.0.0.0', 8, 'ipv4'],
  ['::1', 128, 'ipv6'],
])

const typeOf = ({ family }: ResolvedAddress) =>
  family === 6 ? ('ipv6' as const) : ('ipv4' as const)

export const isPublicAddress = (resolved: ResolvedAddress) =>
  (resolved.family === 4 ||
    GLOBAL_UNICAST_IPV6.check(resolved.address, 'ipv6')) &&
  !SPECIAL_PURPOSE.check(resolved.address, typeOf(resolved))

const isLoopback = (resolved: ResolvedAddress) =>
  LOOPBACK.check(resolved.address, typeOf(resolved))

const FETCH_TIMEOUT = Duration.seconds(5)
const MAX_DOCUMENT_BYTES = 64 * 1024
const MAX_CACHE_LIFETIME = Duration.hours(24)
const DEFAULT_CACHE_LIFETIME = Duration.minutes(5)
const CACHE_CAPACITY = 500

// None when the body passes `limit` bytes; reading stops at that chunk.
const readAtMost = (body: ReadableStream<Uint8Array>, limit: number) =>
  Effect.acquireUseRelease(
    Effect.sync(() => body.getReader()),
    (reader) =>
      Effect.tryPromise({
        try: async () => {
          const decoder = new TextDecoder()
          let text = ''
          let size = 0
          for (;;) {
            const chunk = await reader.read()
            if (chunk.done) {
              return Option.some(text + decoder.decode())
            }
            size += chunk.value.byteLength
            if (size > limit) {
              return Option.none<string>()
            }
            text += decoder.decode(chunk.value, { stream: true })
          }
        },
        catch: () => refuse('unreachable'),
      }),
    (reader) => Effect.tryPromise(() => reader.cancel()).pipe(Effect.ignore)
  )

const directiveSeconds = (directives: ReadonlyArray<string>, name: string) =>
  Array.findFirst(directives, (directive) =>
    pipe(directive, String.startsWith(`${name}=`))
  ).pipe(
    Option.map((directive) => Number(directive.slice(name.length + 1))),
    Option.filter(Number.isFinite)
  )

/**
 * How long a document stays cached, from the Cache-Control of its response,
 * capped at 24 hours. no-store and no-cache keep it out of the cache, and a
 * response without a lifetime gets 5 minutes.
 */
export const cacheLifetime = (
  cacheControl: Option.Option<string>
): Duration.Duration => {
  const directives = pipe(
    cacheControl,
    Option.map((value) =>
      pipe(value, String.toLowerCase, String.split(','), Array.map(String.trim))
    ),
    Option.getOrElse((): ReadonlyArray<string> => [])
  )
  if (
    Array.contains(directives, 'no-store') ||
    Array.contains(directives, 'no-cache')
  ) {
    return Duration.zero
  }
  return pipe(
    directiveSeconds(directives, 's-maxage'),
    Option.orElse(() => directiveSeconds(directives, 'max-age')),
    Option.map((seconds) =>
      Duration.min(Duration.seconds(Math.max(0, seconds)), MAX_CACHE_LIFETIME)
    ),
    Option.getOrElse(() => DEFAULT_CACHE_LIFETIME)
  )
}

const fetchDocument = (
  network: ClientMetadataNetwork['Service'],
  allowLoopback: boolean
) =>
  Effect.fn('ClientMetadata.fetch')(
    function* (url: ClientMetadataUrl) {
      const target = new URL(url)
      const addresses = yield* network.lookup(bareHostname(target))
      if (!Array.isReadonlyArrayNonEmpty(addresses)) {
        return yield* refuse('unreachable')
      }
      const fetchable = Array.every(
        addresses,
        (resolved) =>
          isPublicAddress(resolved) || (allowLoopback && isLoopback(resolved))
      )
      if (!fetchable) {
        return yield* refuse('address')
      }

      const response = yield* network.get(target, addresses)
      if (response.status !== 200) {
        yield* Effect.tryPromise(() => response.body.cancel()).pipe(
          Effect.ignore
        )
        return yield* refuse('status')
      }

      const text = yield* readAtMost(response.body, MAX_DOCUMENT_BYTES).pipe(
        Effect.flatMap((body) =>
          Effect.fromOption(body, () => refuse('too_large'))
        )
      )
      const document = yield* decodeDocument(text).pipe(
        Effect.mapError(() => refuse('invalid'))
      )
      if (document.client_id !== url) {
        return yield* refuse('client_id')
      }
      return { document, lifetime: cacheLifetime(response.cacheControl) }
    },
    Effect.timeoutOrElse({
      duration: FETCH_TIMEOUT,
      orElse: () => Effect.fail(refuse('timeout')),
    })
  )

/**
 * Reads a client's metadata document from its client_id URL and keeps valid
 * documents in a bounded cache for their HTTP lifetime. A refusal is never
 * cached, so the next authorization fetches again. `onColdFetch` runs before
 * a fetch and not on a cache hit; its failure stops the fetch.
 */
export class ClientMetadata extends Context.Service<ClientMetadata>()(
  'ClientMetadata',
  {
    make: Effect.gen(function* () {
      const network = yield* ClientMetadataNetwork
      const allowLoopback = yield* Config.Boolean(
        'CLIENT_METADATA_ALLOW_LOOPBACK'
      ).pipe(Config.withDefault(false))
      const nodeEnv = yield* Config.String('NODE_ENV').pipe(
        Config.withDefault('development')
      )
      if (allowLoopback && nodeEnv === 'production') {
        return yield* Effect.die(
          'CLIENT_METADATA_ALLOW_LOOPBACK is for local development only'
        )
      }
      const cache = yield* Cache.makeWith(
        fetchDocument(network, allowLoopback),
        {
          capacity: CACHE_CAPACITY,
          timeToLive: (exit) =>
            Exit.isSuccess(exit) ? exit.value.lifetime : Duration.zero,
        }
      )
      return {
        resolve: <E, R>(
          url: ClientMetadataUrl,
          onColdFetch: Effect.Effect<void, E, R>
        ): Effect.Effect<ClientMetadataDocument, ClientMetadataError | E, R> =>
          Cache.getOption(cache, url).pipe(
            Effect.flatMap(
              Option.match({
                onSome: Effect.succeed,
                onNone: () =>
                  Effect.andThen(onColdFetch, Cache.get(cache, url)),
              })
            ),
            Effect.map(({ document }) => document)
          ),
      }
    }),
  }
) {
  static readonly layer = Layer.effect(this, this.make)
}
