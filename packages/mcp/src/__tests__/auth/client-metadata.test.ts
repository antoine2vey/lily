import net from 'node:net'
import { parseAuthorizationRequest } from '@lily/mcp/auth/authorization-request'
import {
  ClientMetadata,
  ClientMetadataError,
  ClientMetadataNetwork,
  ClientMetadataNetworkLive,
  type DocumentResponse,
} from '@lily/mcp/auth/client-metadata'
import { OAuthRepository } from '@lily/mcp/auth/oauth-repository'
import {
  OAuthError,
  type OAuthService,
  OAuthServiceLive,
} from '@lily/mcp/auth/oauth-service'
import type { ResolvedAddress } from '@lily/mcp/pinned-https'
import { SCOPES_SUPPORTED } from '@lily/shared/auth'
import { defectOf, failureOf } from '@lily/shared/testing'
import {
  Array as Arr,
  ConfigProvider,
  DateTime,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Option,
} from 'effect'
import { HttpServerRequest } from 'effect/http'
import { TestClock } from 'effect/testing'
import { describe, expect, it } from 'vitest'

const CLIENT_ID = 'https://client.example/oauth/metadata.json'
const REDIRECT_URI = 'https://client.example/oauth/callback'
const PUBLIC: ResolvedAddress = { address: '93.184.215.14', family: 4 }
const LOOPBACK: ResolvedAddress = { address: '127.0.0.1', family: 4 }

const documentJson = (fields: Record<string, unknown> = {}) =>
  JSON.stringify({
    client_id: CLIENT_ID,
    client_name: 'Example',
    redirect_uris: [REDIRECT_URI],
    ...fields,
  })

const respond = (
  body: string | ReadableStream<Uint8Array>,
  {
    status = 200,
    cacheControl,
  }: { status?: number; cacheControl?: string } = {}
): DocumentResponse => ({
  status,
  cacheControl: Option.fromNullishOr(cacheControl),
  body:
    typeof body === 'string'
      ? (new Response(body).body as ReadableStream<Uint8Array>)
      : body,
})

/** A network that records every lookup and request it is asked for. */
const fakeNetwork = ({
  addresses = [PUBLIC],
  answer = () => Effect.succeed(respond(documentJson())),
}: {
  addresses?: ReadonlyArray<ResolvedAddress>
  answer?: (url: URL) => Effect.Effect<DocumentResponse, ClientMetadataError>
} = {}) => {
  const lookups: string[] = []
  const requests: Array<{
    url: string
    addresses: ReadonlyArray<ResolvedAddress>
  }> = []
  const layer = Layer.succeed(ClientMetadataNetwork, {
    lookup: (hostname) =>
      Effect.sync(() => {
        lookups.push(hostname)
        return addresses
      }),
    get: (url, addresses) =>
      Effect.suspend(() => {
        requests.push({ url: url.href, addresses })
        return answer(url)
      }),
  })
  return { layer, lookups, requests }
}

const clientMetadataLayer = (
  network: Layer.Layer<ClientMetadataNetwork>,
  config: Record<string, string> = {}
) =>
  ClientMetadata.layer.pipe(
    Layer.provide(network),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(config)))
  )

const resolve = (url: string) =>
  Effect.flatMap(ClientMetadata, (metadata) =>
    // The service takes a parsed URL; these tests only pass valid ones.
    metadata.resolve(url as never, Effect.void)
  )

const run = <A, E>(
  effect: Effect.Effect<A, E, ClientMetadata>,
  network: ReturnType<typeof fakeNetwork>,
  config: Record<string, string> = {}
) =>
  effect.pipe(
    Effect.provide(
      Layer.merge(clientMetadataLayer(network.layer, config), TestClock.layer())
    ),
    Effect.runPromiseExit
  )

describe('ClientMetadata.resolve', () => {
  it('returns the redirect URIs of a valid document, fetched from the vetted address', async () => {
    const network = fakeNetwork()
    const exit = await run(resolve(CLIENT_ID), network)

    expect(exit).toEqual(
      Exit.succeed({ client_id: CLIENT_ID, redirect_uris: [REDIRECT_URI] })
    )
    expect(network.lookups).toEqual(['client.example'])
    expect(network.requests).toEqual([{ url: CLIENT_ID, addresses: [PUBLIC] }])
  })

  it("accepts Claude's published document, whose grant types include one Lily does not serve", async () => {
    const claude = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
    const network = fakeNetwork({
      answer: () =>
        Effect.succeed(
          respond(
            JSON.stringify({
              client_id: claude,
              client_name: 'Claude',
              client_uri: 'https://claude.ai',
              redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
              grant_types: [
                'authorization_code',
                'refresh_token',
                'urn:ietf:params:oauth:grant-type:jwt-bearer',
              ],
              response_types: ['code'],
              token_endpoint_auth_method: 'none',
            }),
            { cacheControl: 'public, max-age=300' }
          )
        ),
    })

    const exit = await run(resolve(claude), network)

    expect(exit).toEqual(
      Exit.succeed({
        client_id: claude,
        redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
        grant_types: [
          'authorization_code',
          'refresh_token',
          'urn:ietf:params:oauth:grant-type:jwt-bearer',
        ],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      })
    )
  })

  it("accepts ChatGPT's published document, which names private_key_jwt and lists none", async () => {
    const chatgpt = 'https://chatgpt.com/oauth/client.json'
    const published = {
      client_id: chatgpt,
      client_uri: 'https://chatgpt.com/',
      redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
      token_endpoint_auth_method: 'private_key_jwt',
      token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
      grant_types: [
        'authorization_code',
        'refresh_token',
        'urn:ietf:params:oauth:grant-type:jwt-bearer',
      ],
      response_types: ['code'],
      client_name: 'ChatGPT',
      logo_uri: 'https://persistent.oaistatic.com/sonic/misc/openai-logo.png',
      token_endpoint_auth_signing_alg: 'RS256',
      jwks_uri: 'https://chatgpt.com/oauth/jwks.json',
    }
    const network = fakeNetwork({
      answer: () => Effect.succeed(respond(JSON.stringify(published))),
    })

    const exit = await run(resolve(chatgpt), network)

    expect(exit).toEqual(
      Exit.succeed({
        client_id: chatgpt,
        redirect_uris: [
          'https://chatgpt.com/connector_platform_oauth_redirect',
        ],
        token_endpoint_auth_method: 'private_key_jwt',
        token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
        grant_types: published.grant_types,
        response_types: ['code'],
      })
    )
  })

  it('refuses a document whose client_id is not its URL', async () => {
    const network = fakeNetwork({
      answer: () =>
        Effect.succeed(
          respond(
            documentJson({ client_id: 'https://other.example/metadata.json' })
          )
        ),
    })

    const exit = await run(resolve(CLIENT_ID), network)

    expect(failureOf(exit)).toMatchObject({
      _tag: 'ClientMetadataError',
      reason: 'client_id',
    })
  })

  it.each([
    ['a client secret', { client_secret: 'shh' }],
    [
      'a secret authentication method',
      {
        token_endpoint_auth_method: 'client_secret_basic',
      },
    ],
    [
      'only methods other than none',
      {
        token_endpoint_auth_method: 'private_key_jwt',
        token_endpoint_auth_methods_supported: ['private_key_jwt'],
      },
    ],
    [
      'no method and a list without none',
      { token_endpoint_auth_methods_supported: ['private_key_jwt'] },
    ],
    ['no authorization_code grant', { grant_types: ['client_credentials'] }],
    ['no code response type', { response_types: ['token'] }],
    ['no redirect URI', { redirect_uris: [] }],
    ['a script redirect URI', { redirect_uris: ['javascript:alert(1)'] }],
  ])('refuses a document with %s', async (_, fields) => {
    const network = fakeNetwork({
      answer: () => Effect.succeed(respond(documentJson(fields))),
    })

    const exit = await run(resolve(CLIENT_ID), network)

    expect(failureOf(exit)).toMatchObject({
      _tag: 'ClientMetadataError',
      reason: 'invalid',
    })
  })

  it('refuses a body that is not JSON', async () => {
    const network = fakeNetwork({
      answer: () => Effect.succeed(respond('<html>sign in</html>')),
    })

    const exit = await run(resolve(CLIENT_ID), network)

    expect(failureOf(exit)).toMatchObject({
      _tag: 'ClientMetadataError',
      reason: 'invalid',
    })
  })

  it.each<[string, ReadonlyArray<ResolvedAddress>]>([
    ['loopback', [{ address: '127.0.0.1', family: 4 }]],
    ['cloud metadata', [{ address: '169.254.169.254', family: 4 }]],
    ['private', [{ address: '10.1.2.3', family: 4 }]],
    ['CGNAT', [{ address: '100.64.0.1', family: 4 }]],
    ['multicast', [{ address: '224.0.0.1', family: 4 }]],
    ['unspecified', [{ address: '0.0.0.0', family: 4 }]],
    ['IPv6 loopback', [{ address: '::1', family: 6 }]],
    ['IPv6 unique local', [{ address: 'fd12:3456::1', family: 6 }]],
    ['IPv6 link-local', [{ address: 'fe80::1', family: 6 }]],
    ['IPv4-mapped loopback', [{ address: '::ffff:127.0.0.1', family: 6 }]],
    ['6to4 of loopback', [{ address: '2002:7f00:1::1', family: 6 }]],
    [
      'public and private together',
      [PUBLIC, { address: '192.168.1.1', family: 4 }],
    ],
  ])(
    'refuses a host that resolves to a %s address without connecting',
    async (_, addresses) => {
      const network = fakeNetwork({ addresses })

      const exit = await run(resolve(CLIENT_ID), network)

      expect(failureOf(exit)).toMatchObject({
        _tag: 'ClientMetadataError',
        reason: 'address',
      })
      expect(network.requests).toEqual([])
    }
  )

  it('fetches from a public IPv6 address', async () => {
    const address: ResolvedAddress = { address: '2607:6bc0::10', family: 6 }
    const network = fakeNetwork({ addresses: [address] })

    const exit = await run(resolve(CLIENT_ID), network)

    expect(Exit.isSuccess(exit)).toBe(true)
    expect(network.requests).toEqual([{ url: CLIENT_ID, addresses: [address] }])
  })

  it('hands every vetted address to the connection, so it can fall back from IPv6 to IPv4', async () => {
    const addresses: ReadonlyArray<ResolvedAddress> = [
      { address: '2607:6bc0::10', family: 6 },
      PUBLIC,
    ]
    const network = fakeNetwork({ addresses })

    await run(resolve(CLIENT_ID), network)

    expect(network.requests).toEqual([{ url: CLIENT_ID, addresses }])
  })

  it('refuses a host with no address', async () => {
    const network = fakeNetwork({ addresses: [] })

    const exit = await run(resolve(CLIENT_ID), network)

    expect(failureOf(exit)).toMatchObject({
      _tag: 'ClientMetadataError',
      reason: 'unreachable',
    })
    expect(network.requests).toEqual([])
  })

  it('allows loopback only when CLIENT_METADATA_ALLOW_LOOPBACK is set, and never other private ranges', async () => {
    const loopback = fakeNetwork({
      addresses: [{ address: '127.0.0.1', family: 4 }],
    })
    const metadataService = fakeNetwork({
      addresses: [{ address: '169.254.169.254', family: 4 }],
    })
    const allow = { CLIENT_METADATA_ALLOW_LOOPBACK: 'true' }

    expect(Exit.isSuccess(await run(resolve(CLIENT_ID), loopback, allow))).toBe(
      true
    )
    expect(
      failureOf(await run(resolve(CLIENT_ID), metadataService, allow))
    ).toMatchObject({ _tag: 'ClientMetadataError', reason: 'address' })
  })

  it.each(['production', 'prod', 'Production', 'staging'])(
    'refuses to start with the loopback allowance when NODE_ENV is %s',
    async (nodeEnv) => {
      const exit = await run(resolve(CLIENT_ID), fakeNetwork(), {
        CLIENT_METADATA_ALLOW_LOOPBACK: 'true',
        NODE_ENV: nodeEnv,
      })

      expect(defectOf(exit)).toBe(
        'CLIENT_METADATA_ALLOW_LOOPBACK is for local development only'
      )
    }
  )

  it.each(['development', 'test'])(
    'starts with the loopback allowance when NODE_ENV is %s',
    async (nodeEnv) => {
      const exit = await run(resolve(CLIENT_ID), fakeNetwork(), {
        CLIENT_METADATA_ALLOW_LOOPBACK: 'true',
        NODE_ENV: nodeEnv,
      })

      expect(Exit.isSuccess(exit)).toBe(true)
    }
  )

  it('refuses a redirect without following it', async () => {
    const network = fakeNetwork({
      answer: () => Effect.succeed(respond('', { status: 302 })),
    })

    const exit = await run(resolve(CLIENT_ID), network)

    expect(failureOf(exit)).toMatchObject({
      _tag: 'ClientMetadataError',
      reason: 'status',
    })
    expect(network.requests).toHaveLength(1)
  })

  it('refuses a document that takes longer than 5 seconds, headers or body', async () => {
    const stalled = new ReadableStream<Uint8Array>({
      pull: () => new Promise(() => {}),
    })
    for (const answer of [
      () => Effect.never,
      () => Effect.succeed(respond(stalled)),
    ]) {
      const network = fakeNetwork({ answer })
      const exit = await run(
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(resolve(CLIENT_ID))
          yield* TestClock.adjust(Duration.millis(4999))
          expect(fiber.pollUnsafe()).toBeUndefined()
          yield* TestClock.adjust(Duration.millis(1))
          return yield* Fiber.join(fiber)
        }),
        network
      )

      expect(failureOf(exit)).toMatchObject({
        _tag: 'ClientMetadataError',
        reason: 'timeout',
      })
    }
  })

  it('stops reading a body past 64 KB and cancels it', async () => {
    const chunk = new Uint8Array(1024).fill(0x20)
    let pulled = 0
    let cancelled = false
    const endless = new ReadableStream<Uint8Array>(
      {
        pull: (controller) => {
          pulled += chunk.byteLength
          controller.enqueue(chunk)
        },
        cancel: () => {
          cancelled = true
        },
      },
      { highWaterMark: 0 }
    )
    const network = fakeNetwork({
      answer: () => Effect.succeed(respond(endless)),
    })

    const exit = await run(resolve(CLIENT_ID), network)

    expect(failureOf(exit)).toMatchObject({
      _tag: 'ClientMetadataError',
      reason: 'too_large',
    })
    expect(pulled).toBe(64 * 1024 + chunk.byteLength)
    expect(cancelled).toBe(true)
  })

  it('accepts a document of exactly 64 KB', async () => {
    const json = documentJson()
    const padded = `${json}${' '.repeat(64 * 1024 - json.length)}`
    const network = fakeNetwork({
      answer: () => Effect.succeed(respond(padded)),
    })

    expect(Exit.isSuccess(await run(resolve(CLIENT_ID), network))).toBe(true)
  })

  describe('cache', () => {
    const fetchesAfter = (
      cacheControl: string | undefined,
      wait: Duration.Duration
    ) => {
      const network = fakeNetwork({
        answer: () =>
          Effect.succeed(
            respond(documentJson(), cacheControl ? { cacheControl } : {})
          ),
      })
      return run(
        Effect.gen(function* () {
          yield* resolve(CLIENT_ID)
          yield* TestClock.adjust(wait)
          yield* resolve(CLIENT_ID)
        }),
        network
      ).then(() => network.requests.length)
    }

    it('serves a second authorization from the cache within max-age', async () => {
      expect(
        await fetchesAfter('public, max-age=300', Duration.seconds(299))
      ).toBe(1)
    })

    it('fetches again once max-age has passed', async () => {
      expect(
        await fetchesAfter('public, max-age=300', Duration.seconds(300))
      ).toBe(2)
    })

    it('caps a longer lifetime at 24 hours', async () => {
      expect(await fetchesAfter('max-age=604800', Duration.hours(23))).toBe(1)
      expect(await fetchesAfter('max-age=604800', Duration.hours(24))).toBe(2)
    })

    it('keeps a document without a lifetime for 5 minutes', async () => {
      expect(await fetchesAfter(undefined, Duration.minutes(4))).toBe(1)
      expect(await fetchesAfter(undefined, Duration.minutes(5))).toBe(2)
    })

    it('does not cache a no-store document', async () => {
      expect(await fetchesAfter('no-store', Duration.zero)).toBe(2)
    })

    it('does not cache a refusal', async () => {
      let attempt = 0
      const network = fakeNetwork({
        answer: () =>
          Effect.sync(() =>
            attempt++ === 0
              ? respond('', { status: 503 })
              : respond(documentJson())
          ),
      })

      const exit = await run(
        Effect.gen(function* () {
          const first = yield* Effect.exit(resolve(CLIENT_ID))
          const second = yield* resolve(CLIENT_ID)
          return { first, second }
        }),
        network
      )

      expect(Exit.isSuccess(exit)).toBe(true)
      expect(network.requests).toHaveLength(2)
    })
  })
})

describe('ClientMetadataNetworkLive', () => {
  it('connects to the address the lookup vetted, never to a second lookup of the host', async () => {
    // A `.invalid` name never resolves (RFC 6761). The only way a connection
    // reaches this listener is through the vetted address. It reads the TLS
    // ClientHello and hangs up, so the fetch itself fails.
    const hellos: Buffer[] = []
    const listener = net.createServer((socket) =>
      socket.once('data', (hello: Buffer) => {
        hellos.push(hello)
        socket.destroy()
      })
    )
    await new Promise<void>((listening) =>
      listener.listen(0, '127.0.0.1', listening)
    )
    const { port } = listener.address() as net.AddressInfo
    const clientId = `https://cimd-pin.invalid:${port}/client.json`
    const lookups: string[] = []
    const network = Layer.effect(
      ClientMetadataNetwork,
      Effect.map(ClientMetadataNetwork, (live) => ({
        lookup: (hostname: string) =>
          Effect.sync(() => {
            lookups.push(hostname)
            return [LOOPBACK]
          }),
        get: live.get,
      }))
    ).pipe(Layer.provide(ClientMetadataNetworkLive))

    const exit = await resolve(clientId).pipe(
      Effect.provide(
        clientMetadataLayer(network, { CLIENT_METADATA_ALLOW_LOOPBACK: 'true' })
      ),
      Effect.runPromiseExit
    )
    listener.close()

    expect(failureOf(exit)).toMatchObject({
      _tag: 'ClientMetadataError',
      reason: 'unreachable',
    })
    expect(lookups).toEqual(['cimd-pin.invalid'])
    expect(hellos).toHaveLength(1)
    // A TLS handshake record whose SNI names the URL's host.
    expect(hellos[0]?.[0]).toBe(0x16)
    expect(hellos[0]?.includes('cimd-pin.invalid')).toBe(true)
  })
})

/** A rate_limits table: counts per key, in one window that never ends. */
const countingRepository = () => {
  const counts = new Map<string, number>()
  const layer = Layer.mock(OAuthRepository)({
    countAttempt: (key) =>
      Effect.sync(() => {
        const count = (counts.get(key) ?? 0) + 1
        counts.set(key, count)
        return { count, windowStart: DateTime.nowUnsafe() }
      }),
  })
  return { layer, counts }
}

const fromAddress = (ip: string) =>
  HttpServerRequest.fromWeb(
    new Request('http://localhost:3001/oauth/authorize', {
      headers: { 'x-real-ip': ip },
    })
  )

describe('authorization request with a metadata document client_id', () => {
  const authorizeAll = <A, E>(
    effect: Effect.Effect<A, E, OAuthService>,
    network = fakeNetwork(),
    repository = countingRepository()
  ) =>
    effect.pipe(
      Effect.provide(
        OAuthServiceLive.pipe(
          Layer.provide(repository.layer),
          Layer.provide(clientMetadataLayer(network.layer))
        )
      ),
      Effect.runPromiseExit
    )

  const authorizeFrom = (ip: string, params: Record<string, string>) =>
    parseAuthorizationRequest(new URLSearchParams(params)).pipe(
      Effect.provideService(
        HttpServerRequest.HttpServerRequest,
        fromAddress(ip)
      )
    )

  const authorize = (params: Record<string, string>, network = fakeNetwork()) =>
    authorizeAll(authorizeFrom('203.0.113.7', params), network)

  const request = {
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    code_challenge: 'challenge',
    code_challenge_method: 'S256',
  }

  it('accepts a redirect URI that the document lists, without a registration', async () => {
    const exit = await authorize(request)

    expect(exit).toEqual(
      Exit.succeed({
        clientId: CLIENT_ID,
        redirectUri: REDIRECT_URI,
        codeChallenge: 'challenge',
        scopes: [...SCOPES_SUPPORTED],
      })
    )
  })

  it('refuses a redirect URI that the document does not list', async () => {
    const exit = await authorize({
      ...request,
      redirect_uri: 'https://attacker.example/callback',
    })

    expect(failureOf(exit)).toMatchObject({
      _tag: 'OAuthError',
      error: 'invalid_request',
      error_description: 'redirect_uri does not match registered URIs',
    })
  })

  it.each<[string, string, Parameters<typeof fakeNetwork>[0]]>([
    [
      'a private address',
      'address',
      { addresses: [{ address: '169.254.169.254', family: 4 }] },
    ],
    ['no address', 'unreachable', { addresses: [] }],
    [
      'a refused connection',
      'unreachable',
      {
        answer: () =>
          Effect.fail(new ClientMetadataError({ reason: 'unreachable' })),
      },
    ],
    [
      'a redirect',
      'status',
      { answer: () => Effect.succeed(respond('', { status: 302 })) },
    ],
  ])(
    'answers %s with the one fetch description, and logs the reason',
    async (_, reason, network) => {
      const warnings: unknown[] = []
      const capture = Logger.make(({ logLevel, message }) => {
        if (logLevel === 'Warn') warnings.push(message)
      })

      const exit = await authorizeAll(
        authorizeFrom('203.0.113.7', request).pipe(
          Effect.provide(Logger.layer([capture]))
        ),
        fakeNetwork(network)
      )

      expect(failureOf(exit)).toEqual(
        new OAuthError({
          error: 'invalid_client',
          error_description:
            'The client metadata document could not be fetched',
        })
      )
      expect(warnings).toEqual([
        [
          'Refused a client metadata document',
          { reason, host: 'client.example' },
        ],
      ])
    }
  )

  it('names the problem when the document itself is wrong', async () => {
    const network = fakeNetwork({
      answer: () =>
        Effect.succeed(
          respond(documentJson({ client_id: 'https://other.example/x.json' }))
        ),
    })

    const exit = await authorize(request, network)

    expect(failureOf(exit)).toEqual(
      new OAuthError({
        error: 'invalid_client',
        error_description:
          'The client_id in the client metadata document differs from its URL',
      })
    )
  })

  it('accepts a client_id of 2048 characters and refuses a longer one before any lookup', async () => {
    const base = 'https://client.example/'
    const ofLength = (length: number) =>
      `${base}${'a'.repeat(length - base.length)}`
    const echo = fakeNetwork({
      answer: (url) =>
        Effect.succeed(respond(documentJson({ client_id: url.href }))),
    })
    const tooLong = fakeNetwork()

    const longest = await authorize(
      { ...request, client_id: ofLength(2048) },
      echo
    )
    const refused = await authorize(
      { ...request, client_id: ofLength(2049) },
      tooLong
    )

    expect(Exit.isSuccess(longest)).toBe(true)
    expect(failureOf(refused)).toEqual(
      new OAuthError({
        error: 'invalid_client',
        error_description:
          'The client_id is not a valid client metadata document URL',
      })
    )
    expect(tooLong.lookups).toEqual([])
  })

  describe('document fetch limit', () => {
    const documentAt = (n: number) => `https://client.example/clients/${n}.json`
    const echo = () =>
      fakeNetwork({
        answer: (url) =>
          Effect.succeed(respond(documentJson({ client_id: url.href }))),
      })
    const forDocument = (n: number) => ({
      ...request,
      client_id: documentAt(n),
    })

    it('refuses the 31st fetch from one address in the hour before any lookup, with RateLimit-Policy and Retry-After', async () => {
      const network = echo()

      const exit = await authorizeAll(
        Effect.gen(function* () {
          for (let n = 1; n <= 30; n++) {
            yield* authorizeFrom('203.0.113.7', forDocument(n))
          }
          return yield* authorizeFrom('203.0.113.7', forDocument(31))
        }),
        network
      )

      expect(failureOf(exit)).toMatchObject({
        _tag: 'TooManyDocumentFetches',
        headers: {
          'RateLimit-Policy': '"client-metadata-fetch";q=30;w=3600',
          RateLimit: '"client-metadata-fetch";a=0;w=3600',
          'Retry-After': '3600',
        },
      })
      expect(network.lookups).toHaveLength(30)
    })

    it('still serves a cached document to an address past its quota, and counts each address apart', async () => {
      const network = echo()

      const exit = await authorizeAll(
        Effect.gen(function* () {
          for (let n = 1; n <= 31; n++) {
            yield* Effect.exit(authorizeFrom('203.0.113.7', forDocument(n)))
          }
          const cached = yield* authorizeFrom('203.0.113.7', forDocument(1))
          const otherAddress = yield* authorizeFrom(
            '198.51.100.9',
            forDocument(32)
          )
          return [cached.clientId, otherAddress.clientId]
        }),
        network
      )

      expect(exit).toEqual(Exit.succeed([documentAt(1), documentAt(32)]))
      expect(network.lookups).toHaveLength(31)
    })

    it('counts only fetches, so a returning client is never limited', async () => {
      const repository = countingRepository()
      const network = fakeNetwork()

      const exit = await authorizeAll(
        authorizeFrom('203.0.113.7', request).pipe(
          Effect.repeat({ times: 99 })
        ),
        network,
        repository
      )

      expect(Exit.isSuccess(exit)).toBe(true)
      expect(network.requests).toHaveLength(1)
      expect([...repository.counts.values()]).toEqual([1])
    })

    it('counts no fetch for a request that names no client address, and warns once', async () => {
      const repository = countingRepository()
      const network = echo()
      const warnings: unknown[] = []
      const capture = Logger.make(({ logLevel, message }) => {
        if (logLevel === 'Warn') warnings.push(message)
      })
      const unaddressed = HttpServerRequest.fromWeb(
        new Request('http://localhost:3001/oauth/authorize')
      )

      const exit = await authorizeAll(
        Effect.forEach(Arr.range(1, 31), (n) =>
          parseAuthorizationRequest(new URLSearchParams(forDocument(n))).pipe(
            Effect.provideService(
              HttpServerRequest.HttpServerRequest,
              unaddressed
            )
          )
        ).pipe(Effect.provide(Logger.layer([capture]))),
        network,
        repository
      )

      expect(Exit.isSuccess(exit)).toBe(true)
      expect(network.lookups).toHaveLength(31)
      expect(repository.counts.size).toBe(0)
      expect(warnings).toEqual([
        [
          'client-metadata-fetch got no client address (x-real-ip), so requests with none are not counted',
        ],
      ])
    })
  })

  it.each([
    ['http', 'http://client.example/metadata.json'],
    ['a path of /', 'https://client.example/'],
    ['userinfo', 'https://user:pass@client.example/metadata.json'],
    ['a fragment', 'https://client.example/metadata.json#x'],
    ['an empty fragment', 'https://client.example/metadata.json#'],
    ['a dot segment', 'https://client.example/a/../metadata.json'],
    ['an encoded dot segment', 'https://client.example/a/%2e%2e/metadata.json'],
    ['an upper-case host', 'https://Client.example/metadata.json'],
    ['the default port', 'https://client.example:443/metadata.json'],
  ])(
    'refuses an https client_id with %s before any lookup',
    async (_, clientId) => {
      const network = fakeNetwork()

      const exit = await authorize({ ...request, client_id: clientId }, network)

      expect(failureOf(exit)).toMatchObject({
        _tag: 'OAuthError',
        error: 'invalid_client',
        error_description:
          'The client_id is not a valid client metadata document URL',
      })
      expect(network.lookups).toEqual([])
    }
  )
})
