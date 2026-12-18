import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import { signApiJwt } from '@lily/mcp/__tests__/mocks/api-jwt'
import { ApiRateLimitedError, type IApiClient } from '@lily/mcp/api-client'
import { ClientMetadata } from '@lily/mcp/auth/client-metadata'
import { confirmHandler, MESSAGES } from '@lily/mcp/auth/confirm'
import {
  type AuthorizationCode,
  type OAuthClient,
  OAuthRepository,
} from '@lily/mcp/auth/oauth-repository'
import { authorizationServerMetadata } from '@lily/mcp/auth/oauth-routes'
import {
  OAuthService,
  OAuthServiceLive,
  TooManyDocumentFetches,
} from '@lily/mcp/auth/oauth-service'
import { verifyHandler } from '@lily/mcp/auth/verify'
import { ExternalServiceError, type LanguageCode } from '@lily/shared'
import {
  Array as Arr,
  Cause,
  ConfigProvider,
  Console,
  Effect,
  Layer,
  Logger,
  Option,
  Record as Rec,
  References,
  Tracer,
} from 'effect'
import { Cookies, HttpServerRequest, HttpServerResponse } from 'effect/http'
import { SqlError, UnknownError } from 'effect/sql/SqlError'
import { describe, expect, it, vi } from 'vitest'

const SERVER_URL = 'http://localhost:3001'
const REDIRECT_URI = 'https://client.example/callback'

const client: OAuthClient = {
  client_id: 'client-1',
  redirect_uris: [REDIRECT_URI],
}

const authorizationParams = {
  client_id: client.client_id,
  redirect_uri: REDIRECT_URI,
  response_type: 'code',
  code_challenge: 'challenge-1',
  code_challenge_method: 'S256',
  state: 'state-1',
  scope: 'plants:read',
  resource: `${SERVER_URL}/mcp`,
}

const REVIEWER = 'reviewer@example.test'
const INSTANT_CODE = 'instant-code-5b1e9d'

type SendMagicLinkParams = Parameters<IApiClient['sendMagicLink']>[0]
type IssueServiceTokenParams = Parameters<IApiClient['issueServiceToken']>[0]

const authResponse = {
  user: {
    id: 'user-1',
    email: 'alice@example.com',
    name: null,
    firstName: null,
    lastName: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    role: 'user' as const,
    status: 'active' as const,
  },
  refreshToken: 'api-refresh',
  expiresIn: 3600,
}

/**
 * `signs` is the scope claim the API puts on the token it issues for the
 * scopes asked. `null` plays an API that predates scoped sessions and signs
 * an app token.
 */
const makeHarness = ({
  signs = (asked: ReadonlyArray<string>): ReadonlyArray<string> | null => asked,
  email = 'alice@example.com',
  sendFails = Option.none<ExternalServiceError | ApiRateLimitedError>(),
  issueFails = Option.none<ExternalServiceError>(),
  saveFails = Option.none<SqlError>(),
  confirmWith = confirmHandler,
  warnings = [] as Array<unknown>,
  reviewers = [] as ReadonlyArray<string>,
} = {}) => {
  const magicLinks: Array<SendMagicLinkParams> = []
  const serviceTokenCalls: Array<IssueServiceTokenParams> = []
  const authCodes: AuthorizationCode[] = []
  const issued: string[] = []
  const logs: string[] = []
  const spans: Array<Tracer.NativeSpan> = []
  const record = (...args: ReadonlyArray<unknown>) => {
    logs.push(JSON.stringify(args))
  }

  const layer = Layer.mergeAll(
    OAuthServiceLive.pipe(
      Layer.provide(Layer.mock(ClientMetadata)({})),
      Layer.provideMerge(
        Layer.mock(OAuthRepository)({
          getClient: (id) =>
            Effect.succeed(
              id === client.client_id ? Option.some(client) : Option.none()
            ),
          saveAuthorizationCode: (code) =>
            Option.match(saveFails, {
              onNone: () =>
                Effect.sync(() => {
                  authCodes.push(code)
                }),
              onSome: Effect.fail,
            }),
        })
      )
    ),
    createMockApiClient({
      sendMagicLink: (params) =>
        Option.match(sendFails, {
          onNone: () =>
            Effect.sync(() => {
              magicLinks.push(params)
              return Arr.contains(reviewers, params.email)
                ? { message: 'sent', instantCode: INSTANT_CODE }
                : { message: 'sent' }
            }),
          onSome: Effect.fail,
        }),
      issueServiceToken: (params) =>
        Option.isSome(issueFails)
          ? Effect.fail(issueFails.value)
          : Effect.promise(async () => {
              serviceTokenCalls.push(params)
              const accessToken = await signApiJwt({
                email,
                scopes: signs(params.scopes),
              })
              issued.push(accessToken)
              return { ...authResponse, accessToken }
            }),
    }),
    Logger.layer([
      Logger.make(({ logLevel, message, cause, fiber }) => {
        if (logLevel === 'Warn') warnings.push(message)
        record(
          logLevel,
          message,
          fiber.getRef(References.CurrentLogAnnotations),
          Cause.pretty(cause)
        )
      }),
    ]),
    Layer.succeed(References.MinimumLogLevel, 'All'),
    Layer.succeed(
      Tracer.Tracer,
      Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options)
          spans.push(span)
          return span
        },
      })
    ),
    Layer.succeed(
      Console.Console,
      Object.assign(Object.create(console), {
        log: record,
        info: record,
        warn: record,
        error: record,
        debug: record,
      })
    ),
    ConfigProvider.layer(
      ConfigProvider.fromUnknown({
        MCP_SERVER_URL: SERVER_URL,
        SERVICE_TOKEN_SECRET: 'test-service-secret',
      })
    )
  )

  const run = (
    handler: typeof confirmWith | typeof verifyHandler,
    request: Request
  ) =>
    Effect.runPromise(
      handler.pipe(
        Effect.provideService(
          HttpServerRequest.HttpServerRequest,
          HttpServerRequest.fromWeb(request)
        ),
        Effect.provide(layer)
      )
    )

  const confirm = (
    params: Record<string, string>,
    email = 'alice@example.com',
    {
      form = {},
      headers = {},
    }: {
      form?: Record<string, string>
      headers?: Record<string, string>
    } = {}
  ) =>
    run(
      confirmWith,
      new Request(`${SERVER_URL}/confirm?${new URLSearchParams(params)}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          ...headers,
        },
        body: new URLSearchParams({ email, ...form }).toString(),
      })
    )

  const verify = (
    url: string,
    cookie?: string,
    headers: Record<string, string> = {}
  ) =>
    run(
      verifyHandler,
      new Request(url, {
        headers: { ...headers, ...(cookie ? { cookie } : {}) },
      })
    )

  /** Runs the whole sign-in in one browser and returns the response to the emailed link. */
  const signIn = async (
    params: Record<string, string>,
    magicCode: string,
    form: Record<string, string> = {}
  ) => {
    magicLinks.length = 0
    const confirmed = await confirm(params, 'alice@example.com', { form })
    const [setCookie] = setCookieHeaders(confirmed)
    return verify(
      `${magicLinks[0]?.callbackUrl}&code=${magicCode}`,
      cookiePair(setCookie ?? '')
    )
  }

  const traced = () =>
    JSON.stringify(
      Arr.map(spans, (span) => ({
        name: span.name,
        attributes: [...span.attributes],
        events: Arr.map(span.events, ([name, , attributes]) => ({
          name,
          attributes,
        })),
      }))
    )

  return {
    magicLinks,
    serviceTokenCalls,
    authCodes,
    issued,
    logs,
    traced,
    confirm,
    verify,
    signIn,
  }
}

const bodyText = (response: HttpServerResponse.HttpServerResponse) =>
  HttpServerResponse.toWeb(response).text()

const setCookieHeaders = (response: HttpServerResponse.HttpServerResponse) =>
  Cookies.toSetCookieHeaders(response.cookies)

const apiFailure = (statusCode: number) =>
  new ExternalServiceError({
    service: 'api',
    method: 'POST',
    url: 'http://api.internal/internal/magic-link',
    statusCode,
    message: `StatusCode: non 2xx status code (${statusCode})`,
  })

const cookiePair = (setCookie: string) => setCookie.split(';')[0] ?? ''

const emailedLink = (harness: ReturnType<typeof makeHarness>, code: string) =>
  `${harness.magicLinks[0]?.callbackUrl}&code=${code}`

describe('magic link binding', () => {
  it('POST /confirm sends no email when redirect_uri is not registered', async () => {
    const harness = makeHarness()

    const response = await harness.confirm({
      ...authorizationParams,
      redirect_uri: 'https://attacker.example/callback',
    })

    expect(response.status).toBe(400)
    expect(harness.magicLinks).toEqual([])
  })

  it('GET /verify without the binding cookie spends neither the magic link nor an auth code', async () => {
    const harness = makeHarness()
    await harness.confirm(authorizationParams)

    const response = await harness.verify(emailedLink(harness, 'magic-1'))

    expect(response.status).toBe(400)
    expect(await bodyText(response)).toContain('same browser')
    expect(harness.serviceTokenCalls).toEqual([])
    expect(harness.authCodes).toEqual([])
  })

  it('GET /verify with a cookie from another authorization attempt is refused', async () => {
    const harness = makeHarness()
    await harness.confirm(authorizationParams)
    const [firstLink] = harness.magicLinks
    const otherAttempt = await harness.confirm(
      { ...authorizationParams, code_challenge: 'challenge-2' },
      'bob@example.com'
    )
    const otherCookie = cookiePair(setCookieHeaders(otherAttempt)[0] ?? '')

    const response = await harness.verify(
      `${firstLink?.callbackUrl}&code=magic-1`,
      otherCookie
    )

    expect(response.status).toBe(400)
    expect(harness.serviceTokenCalls).toEqual([])
    expect(harness.authCodes).toEqual([])
  })

  it('completes in the browser that started the authorization', async () => {
    const harness = makeHarness()

    const confirmed = await harness.confirm(authorizationParams)
    expect(confirmed.status).toBe(200)

    const [setCookie] = setCookieHeaders(confirmed)
    expect(setCookie).toMatch(/HttpOnly/i)
    expect(setCookie).toMatch(/SameSite=Lax/i)

    const callbackUrl = new URL(harness.magicLinks[0]?.callbackUrl ?? '')
    expect(callbackUrl.origin + callbackUrl.pathname).toBe(
      `${SERVER_URL}/verify`
    )
    expect([...callbackUrl.searchParams.keys()]).toEqual(['pending'])

    const response = await harness.verify(
      emailedLink(harness, 'magic-1'),
      cookiePair(setCookie ?? '')
    )

    expect(response.status).toBe(302)
    const location = new URL(response.headers.location ?? '')
    expect(location.origin + location.pathname).toBe(REDIRECT_URI)
    expect(location.searchParams.get('state')).toBe('state-1')
    expect(location.searchParams.get('iss')).toBe(
      authorizationServerMetadata(SERVER_URL).issuer
    )
    expect(harness.serviceTokenCalls).toEqual([
      { magicLinkCode: 'magic-1', scopes: ['plants:read'], language: 'en' },
    ])
    expect(harness.authCodes).toHaveLength(1)
    expect(location.searchParams.get('code')).toBe(
      harness.authCodes[0]?.authorizationCode
    )
    expect(harness.authCodes[0]).toMatchObject({
      clientId: client.client_id,
      userId: 'user-1',
      redirectUri: REDIRECT_URI,
      codeChallenge: 'challenge-1',
      scopes: ['plants:read'],
      state: 'state-1',
      resource: `${SERVER_URL}/mcp`,
    })
    expect(setCookieHeaders(response)[0]).toMatch(/Max-Age=0|Expires=/i)
  })

  describe('a reviewer address', () => {
    /** Everything the browser receives in the answer to its form. */
    const whatTheBrowserGets = async (
      response: HttpServerResponse.HttpServerResponse
    ) =>
      JSON.stringify({
        headers: response.headers,
        cookies: setCookieHeaders(response),
        body: await bodyText(response),
      })

    it('signs in at once and sends the browser on to the client', async () => {
      const harness = makeHarness({ reviewers: [REVIEWER] })

      const response = await harness.confirm(authorizationParams, REVIEWER, {
        form: { timezone: 'Europe/Paris' },
      })

      expect(response.status).toBe(200)
      const { redirect } = JSON.parse(await bodyText(response))
      const location = new URL(redirect)
      expect(location.origin + location.pathname).toBe(REDIRECT_URI)
      expect(location.searchParams.get('state')).toBe('state-1')
      expect(location.searchParams.get('iss')).toBe(
        authorizationServerMetadata(SERVER_URL).issuer
      )
      expect(location.searchParams.get('code')).toBe(
        harness.authCodes[0]?.authorizationCode
      )
      expect(harness.serviceTokenCalls).toEqual([
        {
          magicLinkCode: INSTANT_CODE,
          scopes: ['plants:read'],
          timezone: 'Europe/Paris',
          language: 'en',
        },
      ])
      expect(harness.authCodes).toHaveLength(1)
      expect(harness.authCodes[0]).toMatchObject({
        clientId: client.client_id,
        redirectUri: REDIRECT_URI,
        codeChallenge: 'challenge-1',
        scopes: ['plants:read'],
        state: 'state-1',
        resource: `${SERVER_URL}/mcp`,
      })
    })

    it('stores the MCP endpoint as the resource of a code asked for with a trailing slash', async () => {
      const harness = makeHarness({ reviewers: [REVIEWER] })

      await harness.confirm(
        { ...authorizationParams, resource: `${SERVER_URL}/mcp/` },
        REVIEWER
      )

      expect(harness.authCodes).toHaveLength(1)
      expect(harness.authCodes[0]?.resource).toBe(`${SERVER_URL}/mcp`)
    })

    it('refuses a resource that is not this server and logs only its host', async () => {
      const harness = makeHarness({ reviewers: [REVIEWER] })

      const response = await harness.confirm(
        {
          ...authorizationParams,
          resource: 'https://evil.example/private-path?tenant=acme',
        },
        REVIEWER
      )

      expect(response.status).toBe(400)
      expect(harness.magicLinks).toEqual([])
      expect(harness.authCodes).toEqual([])
      const log = harness.logs.join('\n')
      expect(log).toContain('evil.example')
      expect(log).not.toContain('private-path')
      expect(log).not.toContain('tenant')
    })

    it('spends the code on the server, so the browser never receives it', async () => {
      const harness = makeHarness({ reviewers: [REVIEWER] })

      const response = await harness.confirm(authorizationParams, REVIEWER)

      expect(harness.serviceTokenCalls).toHaveLength(1)
      expect(await whatTheBrowserGets(response)).not.toContain(INSTANT_CODE)
      expect(setCookieHeaders(response)).toEqual([])
    })

    it('leaves a second browser that replays the form with a code only the client can redeem', async () => {
      const harness = makeHarness({ reviewers: [REVIEWER] })

      const first = await harness.confirm(authorizationParams, REVIEWER)
      const replay = await harness.confirm(authorizationParams, REVIEWER)

      const codeOf = async (response: HttpServerResponse.HttpServerResponse) =>
        new URL(JSON.parse(await bodyText(response)).redirect).searchParams.get(
          'code'
        )
      expect(await codeOf(replay)).not.toBe(await codeOf(first))
      expect(Arr.map(harness.authCodes, (code) => code.codeChallenge)).toEqual([
        'challenge-1',
        'challenge-1',
      ])
      expect(await whatTheBrowserGets(replay)).not.toContain(INSTANT_CODE)
    })

    it('still sets the binding cookie and sends a link to an address off the list', async () => {
      const harness = makeHarness({ reviewers: [REVIEWER] })

      const response = await harness.confirm(authorizationParams)

      expect(response.status).toBe(200)
      expect(JSON.parse(await bodyText(response))).toEqual({
        message: 'Magic link sent',
      })
      expect(setCookieHeaders(response)[0]).toMatch(/^lily_mcp_pending=/)
      expect(harness.serviceTokenCalls).toEqual([])
      expect(harness.authCodes).toEqual([])
    })

    it('answers 500 without a code when the API session lacks the granted scopes', async () => {
      const harness = makeHarness({
        reviewers: [REVIEWER],
        signs: () => ['account:read'],
      })

      const response = await harness.confirm(authorizationParams, REVIEWER)

      expect(response.status).toBe(500)
      expect(JSON.parse(await bodyText(response))).toEqual({
        error: MESSAGES.en.failed,
      })
      expect(harness.authCodes).toEqual([])
    })

    it('writes neither the code nor the authorization code to a log or a span', async () => {
      const harness = makeHarness({ reviewers: [REVIEWER] })

      const response = await harness.confirm(authorizationParams, REVIEWER)

      expect(response.status).toBe(200)
      const authorizationCode = harness.authCodes[0]?.authorizationCode ?? ''
      expect(authorizationCode).not.toBe('')
      for (const sink of [harness.logs.join('\n'), harness.traced()]) {
        expect(sink).not.toContain(INSTANT_CODE)
        expect(sink).not.toContain(authorizationCode)
      }
    })

    it('answers 500 without the code when the authorization code cannot be saved', async () => {
      const harness = makeHarness({
        reviewers: [REVIEWER],
        saveFails: Option.some(
          new SqlError({
            reason: new UnknownError({ cause: new Error('down') }),
          })
        ),
      })

      const response = await harness.confirm(authorizationParams, REVIEWER)

      expect(response.status).toBe(500)
      expect(JSON.parse(await bodyText(response))).toEqual({
        error: MESSAGES.en.failed,
      })
      expect(await whatTheBrowserGets(response)).not.toContain(INSTANT_CODE)
    })

    it('answers 500 when the API refuses the code', async () => {
      const harness = makeHarness({
        reviewers: [REVIEWER],
        issueFails: Option.some(apiFailure(401)),
      })

      const response = await harness.confirm(authorizationParams, REVIEWER)

      expect(response.status).toBe(500)
      expect(await whatTheBrowserGets(response)).not.toContain(INSTANT_CODE)
      expect(harness.authCodes).toEqual([])
    })
  })

  describe('the API session of the connection', () => {
    it('signs in to the API with the scopes of the authorization and keeps that session on the code until it is exchanged', async () => {
      const harness = makeHarness()

      const response = await harness.signIn(authorizationParams, 'magic-1')

      expect(response.status).toBe(302)
      expect(harness.serviceTokenCalls).toEqual([
        { magicLinkCode: 'magic-1', scopes: ['plants:read'], language: 'en' },
      ])
      expect(harness.authCodes[0]?.apiSession).toEqual(
        Option.some({
          apiJwt: harness.issued[0],
          apiRefreshToken: 'api-refresh',
        })
      )
    })

    it('keeps the session of a step-up on its own code', async () => {
      const harness = makeHarness()
      await harness.signIn(authorizationParams, 'magic-1')

      await harness.signIn(
        {
          ...authorizationParams,
          code_challenge: 'challenge-2',
          scope: 'plants:read plants:write',
        },
        'magic-2'
      )

      expect(harness.authCodes[1]).toMatchObject({
        scopes: ['plants:read', 'plants:write'],
        apiSession: Option.some({
          apiJwt: harness.issued[1],
          apiRefreshToken: 'api-refresh',
        }),
      })
    })

    it('accepts a session whose JWT payload carries base64url characters', async () => {
      const harness = makeHarness({ email: 'a~b@example.com' })

      const response = await harness.signIn(authorizationParams, 'magic-1')

      expect(harness.issued[0]?.split('.')[1]).toMatch(/[-_]/)
      expect(response.status).toBe(302)
      expect(harness.authCodes).toHaveLength(1)
    })

    it.each([
      ['an app token', () => null],
      ['fewer scopes', () => ['plants:read']],
      ['more scopes', () => ['plants:read', 'plants:write', 'plants:delete']],
    ])('issues no code when the API signs %s', async (_, signs) => {
      const harness = makeHarness({ signs })

      const response = await harness.signIn(
        { ...authorizationParams, scope: 'plants:read plants:write' },
        'magic-1'
      )

      expect(response.status).toBe(400)
      expect(await bodyText(response)).toContain('Service unavailable')
      expect(harness.authCodes).toEqual([])
    })
  })

  describe('a sign-in that may create an account', () => {
    it('sends the link in the language of the consent page, for the address of the browser', async () => {
      const harness = makeHarness()

      await harness.confirm(authorizationParams, 'alice@example.com', {
        form: { language: 'fr' },
        headers: { 'x-real-ip': '203.0.113.7', 'accept-language': 'en' },
      })

      expect(harness.magicLinks).toMatchObject([
        { language: 'fr', clientIp: '203.0.113.7' },
      ])
    })

    it("falls back to the browser's language when the form names none Lily speaks", async () => {
      const harness = makeHarness()

      await harness.confirm(authorizationParams, 'alice@example.com', {
        form: { language: 'de' },
        headers: { 'accept-language': 'fr-CA,en;q=0.8' },
      })

      expect(harness.magicLinks).toMatchObject([{ language: 'fr' }])
    })

    it('gives the API the zone and language of the browser that asked for the link', async () => {
      const harness = makeHarness()

      const response = await harness.signIn(authorizationParams, 'magic-1', {
        timezone: 'Europe/Paris',
        language: 'fr',
      })

      expect(response.status).toBe(302)
      expect(harness.serviceTokenCalls).toEqual([
        {
          magicLinkCode: 'magic-1',
          scopes: ['plants:read'],
          timezone: 'Europe/Paris',
          language: 'fr',
        },
      ])
    })

    it('drops a zone that does not resolve, and still signs in', async () => {
      const harness = makeHarness()

      const response = await harness.signIn(authorizationParams, 'magic-1', {
        timezone: '<script>alert(1)</script>',
      })

      expect(response.status).toBe(302)
      expect(harness.serviceTokenCalls).toEqual([
        { magicLinkCode: 'magic-1', scopes: ['plants:read'], language: 'en' },
      ])
    })

    it.each([
      [
        'en',
        3552,
        'Too many sign-in links were requested. Wait 60 minutes, then try again.',
      ],
      [
        'fr',
        3552,
        'Trop de liens de connexion ont été demandés. Patientez 60 minutes, puis réessayez.',
      ],
      [
        'en',
        61,
        'Too many sign-in links were requested. Wait 2 minutes, then try again.',
      ],
      [
        'fr',
        1,
        'Trop de liens de connexion ont été demandés. Patientez 1 minute, puis réessayez.',
      ],
      [
        'en',
        3600,
        'Too many sign-in links were requested. Wait 60 minutes, then try again.',
      ],
    ])(
      'answers 429 in %s with the wait the API gives (%s s)',
      async (language, seconds, sentence) => {
        const harness = makeHarness({
          sendFails: Option.some(
            new ApiRateLimitedError({ retryAfter: Option.some(seconds) })
          ),
        })

        const response = await harness.confirm(
          authorizationParams,
          'alice@example.com',
          { form: { language } }
        )

        expect(response.status).toBe(429)
        expect(JSON.parse(await bodyText(response))).toEqual({
          error: sentence,
        })
        const web = HttpServerResponse.toWeb(response)
        expect(web.headers.get('retry-after')).toBe(`${seconds}`)
        expect(web.headers.get('set-cookie')).toBeNull()
      }
    )

    it.each([
      [
        'en',
        'Too many sign-in links were requested. Please wait and try again later.',
      ],
      [
        'fr',
        'Trop de liens de connexion ont été demandés. Patientez, puis réessayez plus tard.',
      ],
    ])(
      'answers 429 in %s without a wait when the API gives none it can read',
      async (language, sentence) => {
        const harness = makeHarness({
          sendFails: Option.some(
            new ApiRateLimitedError({ retryAfter: Option.none() })
          ),
        })

        const response = await harness.confirm(
          authorizationParams,
          'alice@example.com',
          { form: { language } }
        )

        expect(response.status).toBe(429)
        expect(JSON.parse(await bodyText(response))).toEqual({
          error: sentence,
        })
        const web = HttpServerResponse.toWeb(response)
        expect(web.headers.get('retry-after')).toBeNull()
        expect(web.headers.get('set-cookie')).toBeNull()
      }
    )

    it.each([
      [
        'en',
        'Too many connections were started from this network. Try again later.',
      ],
      [
        'fr',
        'Trop de connexions ont été lancées depuis ce réseau. Réessayez plus tard.',
      ],
    ])(
      'answers 429 in %s with the wait of the document fetch limit',
      async (language, sentence) => {
        const headers = {
          'RateLimit-Policy': '"client-metadata-fetch";q=30;w=3600',
          RateLimit: '"client-metadata-fetch";a=0;w=3540',
          'Retry-After': '3540',
        }
        const response = await Effect.runPromise(
          confirmHandler.pipe(
            Effect.provideService(
              HttpServerRequest.HttpServerRequest,
              HttpServerRequest.fromWeb(
                new Request(
                  `${SERVER_URL}/confirm?${new URLSearchParams(authorizationParams)}`,
                  {
                    method: 'POST',
                    headers: {
                      'content-type': 'application/x-www-form-urlencoded',
                    },
                    body: new URLSearchParams({
                      email: 'alice@example.com',
                      language,
                    }).toString(),
                  }
                )
              )
            ),
            Effect.provide(
              Layer.mergeAll(
                Layer.mock(OAuthService)({
                  getClient: () =>
                    Effect.fail(new TooManyDocumentFetches({ headers })),
                }),
                createMockApiClient(),
                ConfigProvider.layer(
                  ConfigProvider.fromUnknown({
                    MCP_SERVER_URL: SERVER_URL,
                    SERVICE_TOKEN_SECRET: 'test-service-secret',
                  })
                )
              )
            )
          )
        )

        expect(response.status).toBe(429)
        expect(JSON.parse(await bodyText(response))).toEqual({
          error: sentence,
        })
        const web = HttpServerResponse.toWeb(response)
        expect({
          retryAfter: web.headers.get('retry-after'),
          rateLimit: web.headers.get('ratelimit'),
          rateLimitPolicy: web.headers.get('ratelimit-policy'),
          setCookie: web.headers.get('set-cookie'),
        }).toEqual({
          retryAfter: '3540',
          rateLimit: '"client-metadata-fetch";a=0;w=3540',
          rateLimitPolicy: '"client-metadata-fetch";q=30;w=3600',
          setCookie: null,
        })
      }
    )

    it.each([
      [
        'en',
        'a domain without a dot',
        'foo@bar',
        'Enter a valid email address.',
      ],
      [
        'en',
        'an address past 254 characters',
        `${'a'.repeat(250)}@b.co`,
        'Enter a valid email address.',
      ],
    ])(
      'answers 400 in %s to %s, which the API refuses, without asking the API for a link',
      async (language, _, email, sentence) => {
        const harness = makeHarness()

        const response = await harness.confirm(authorizationParams, email, {
          form: { language },
        })

        expect(response.status).toBe(400)
        expect(JSON.parse(await bodyText(response))).toEqual({
          error: sentence,
        })
        expect(harness.magicLinks).toEqual([])
      }
    )

    it('asks the API for a link for an address with spaces around it, which the API trims', async () => {
      const harness = makeHarness()

      const response = await harness.confirm(
        authorizationParams,
        ' alice@example.com '
      )

      expect(response.status).toBe(200)
      expect(harness.magicLinks).toHaveLength(1)
    })

    it('answers 500 when the API fails for another reason', async () => {
      const harness = makeHarness({
        sendFails: Option.some(apiFailure(503)),
      })

      const response = await harness.confirm(authorizationParams)

      expect(response.status).toBe(500)
      expect(JSON.parse(await bodyText(response))).toEqual({
        error: 'Request failed. Please try again.',
      })
    })
  })
  describe('the address the link counts against', () => {
    const CLOUDFLARE_EDGE = '172.68.10.4'

    it.each([
      [
        'the peer the edge saw, whatever the browser forged',
        {
          'x-real-ip': '198.51.100.23',
          'x-forwarded-for': '10.9.9.9',
          'cf-connecting-ip': '10.0.0.1',
        },
        Option.some('198.51.100.23'),
      ],
      [
        'the visitor Cloudflare names when Cloudflare connected',
        {
          'x-real-ip': CLOUDFLARE_EDGE,
          'x-forwarded-for': '10.9.9.9',
          'cf-connecting-ip': '203.0.113.9',
        },
        Option.some('203.0.113.9'),
      ],
      [
        'none when only the browser names an address',
        { 'x-forwarded-for': '10.9.9.9', 'cf-connecting-ip': '10.0.0.1' },
        Option.none(),
      ],
      [
        'none when the edge header is not an address',
        { 'x-real-ip': 'unknown' },
        Option.none(),
      ],
    ])('is %s', async (_, headers, address) => {
      const harness = makeHarness()

      await harness.confirm(authorizationParams, 'alice@example.com', {
        headers,
      })

      expect(harness.magicLinks).toHaveLength(1)
      expect(Option.fromUndefinedOr(harness.magicLinks[0]?.clientIp)).toEqual(
        address
      )
    })

    it('warns once per process when the edge names no address', async () => {
      vi.resetModules()
      const fresh = await import('@lily/mcp/auth/confirm')
      const warnings: Array<unknown> = []
      const harness = makeHarness({
        confirmWith: fresh.confirmHandler,
        warnings,
      })

      await harness.confirm(authorizationParams, 'a@example.com')
      await harness.confirm(authorizationParams, 'b@example.com')
      await harness.confirm(authorizationParams, 'c@example.com', {
        headers: { 'x-real-ip': '198.51.100.23' },
      })

      expect(harness.magicLinks).toHaveLength(3)
      expect(warnings).toEqual([
        [
          'POST /confirm got no client address (x-real-ip), so sign-in links count only against the limits of their email',
        ],
      ])
    })
  })

  describe('the words of the consent form', () => {
    const LANGUAGES: ReadonlyArray<LanguageCode> = ['en', 'fr']
    type Key = keyof (typeof MESSAGES)['en']

    /** How to make /confirm answer with each message, and what it answers. */
    const TRIGGERS: {
      readonly [K in Key]: {
        readonly email: string
        readonly sendFails: Option.Option<
          ExternalServiceError | ApiRateLimitedError
        >
        readonly expected: (messages: (typeof MESSAGES)[LanguageCode]) => string
      }
    } = {
      emailRequired: {
        email: '',
        sendFails: Option.none(),
        expected: (messages) => messages.emailRequired,
      },
      invalidEmail: {
        email: 'foo@bar',
        sendFails: Option.none(),
        expected: (messages) => messages.invalidEmail,
      },
      tooManyLinks: {
        email: 'alice@example.com',
        sendFails: Option.some(
          new ApiRateLimitedError({ retryAfter: Option.some(300) })
        ),
        expected: (messages) => messages.tooManyLinks(5),
      },
      tooManyLinksLater: {
        email: 'alice@example.com',
        sendFails: Option.some(
          new ApiRateLimitedError({ retryAfter: Option.none() })
        ),
        expected: (messages) => messages.tooManyLinksLater,
      },
      failed: {
        email: 'alice@example.com',
        sendFails: Option.some(apiFailure(503)),
        expected: (messages) => messages.failed,
      },
    }

    const answerTo = async (language: LanguageCode, key: Key) => {
      const { email, sendFails } = TRIGGERS[key]
      const response = await makeHarness({ sendFails }).confirm(
        authorizationParams,
        email,
        { form: { language } }
      )
      const body: { error: string } = JSON.parse(await bodyText(response))
      return body.error
    }

    it.each(
      Arr.flatMap(LANGUAGES, (language) =>
        Arr.map(Rec.keys(MESSAGES.en), (key) => [language, key] as const)
      )
    )('answers in %s with its %s message', async (language, key) => {
      expect(await answerTo(language, key)).toBe(
        TRIGGERS[key].expected(MESSAGES[language])
      )
    })

    it('refuses a request Lily cannot accept in the language of the page', async () => {
      const harness = makeHarness()

      const response = await harness.confirm(
        { ...authorizationParams, redirect_uri: 'https://attacker.example/cb' },
        'alice@example.com',
        { form: { language: 'fr' } }
      )

      expect(response.status).toBe(400)
      expect(JSON.parse(await bodyText(response))).toEqual({
        error:
          'L’app a envoyé une demande de connexion que Lily ne peut pas accepter.',
      })
    })
  })

  describe('the page the emailed link opens when it fails', () => {
    const pageText = async (
      response: HttpServerResponse.HttpServerResponse
    ) => {
      const html = await bodyText(response)
      return {
        status: response.status,
        lang: /<html lang="(\w+)">/.exec(html)?.[1],
        message: /<p>([^<]*)<\/p>/.exec(html)?.[1],
      }
    }

    it.each([
      [
        'en',
        'en-US,en;q=0.9',
        'This link must be opened in the same browser where you started connecting. Go back to that browser and request a new link.',
      ],
      [
        'fr',
        'fr-FR,fr;q=0.9',
        'Ce lien doit être ouvert dans le navigateur où vous avez commencé la connexion. Retournez dans ce navigateur et demandez un nouveau lien.',
      ],
    ])(
      'says in %s that the link belongs to another browser',
      async (lang, acceptLanguage, message) => {
        const harness = makeHarness()
        await harness.confirm(authorizationParams)

        const response = await harness.verify(
          emailedLink(harness, 'magic-1'),
          undefined,
          { 'accept-language': acceptLanguage }
        )

        expect(await pageText(response)).toEqual({ status: 400, lang, message })
      }
    )

    it('tells caches that a page whose language the browser picked varies with Accept-Language', async () => {
      const harness = makeHarness()
      await harness.confirm(authorizationParams)

      const [noCookie, noCode] = await Promise.all([
        harness.verify(emailedLink(harness, 'magic-1'), undefined, {
          'accept-language': 'fr',
        }),
        harness.verify(`${SERVER_URL}/verify`, undefined, {
          'accept-language': 'fr',
        }),
      ])

      expect(
        Arr.map([noCookie, noCode], (response) =>
          HttpServerResponse.toWeb(response).headers.get('vary')
        )
      ).toEqual(['Accept-Language', 'Accept-Language'])
    })

    it('leaves Vary off a page whose language the consent page sent', async () => {
      const harness = makeHarness({
        issueFails: Option.some(apiFailure(401)),
      })

      const response = await harness.signIn(authorizationParams, 'magic-1', {
        language: 'fr',
      })

      expect(await pageText(response)).toMatchObject({ lang: 'fr' })
      expect(HttpServerResponse.toWeb(response).headers.get('vary')).toBeNull()
    })

    it.each([
      [
        'its database fails',
        {
          saveFails: Option.some(
            new SqlError({
              reason: new UnknownError({
                cause: new Error('down'),
                message: 'down',
              }),
            })
          ),
        },
      ],
      [
        'the API session lacks the scopes of the authorization',
        { signs: () => ['account:read'] },
      ],
    ])(
      'says in the language the consent page sent that the service is unavailable when %s',
      async (_, options) => {
        const harness = makeHarness(options)

        const response = await harness.signIn(authorizationParams, 'magic-1', {
          language: 'fr',
        })

        expect(await pageText(response)).toEqual({
          status: 400,
          lang: 'fr',
          message: 'Service indisponible. Veuillez réessayer.',
        })
        expect(harness.authCodes).toEqual([])
      }
    )

    it.each([
      [401, 'fr', 'Code invalide ou expiré'],
      [404, 'fr', 'Code invalide ou expiré'],
      [400, 'fr', 'Code invalide ou expiré'],
      [400, 'en', 'Invalid or expired code'],
      [409, 'en', 'Service unavailable. Please try again.'],
      [503, 'fr', 'Service indisponible. Veuillez réessayer.'],
    ])(
      'answers an API %s in the language the consent page sent (%s), without the status',
      async (statusCode, lang, message) => {
        const harness = makeHarness({
          issueFails: Option.some(apiFailure(statusCode)),
        })

        const response = await harness.signIn(authorizationParams, 'magic-1', {
          language: lang,
        })

        expect(await pageText(response)).toEqual({
          status: 400,
          lang,
          message,
        })
        expect(await bodyText(response)).not.toContain(`${statusCode}`)
      }
    )

    it('logs an API failure the page does not show, and not a spent code', async () => {
      const failing = makeHarness({
        issueFails: Option.some(apiFailure(503)),
      })
      const spent = makeHarness({
        issueFails: Option.some(apiFailure(400)),
      })

      await failing.signIn(authorizationParams, 'magic-1')
      await spent.signIn(authorizationParams, 'magic-1')

      const verifyErrors = (logs: ReadonlyArray<string>) =>
        Arr.filter(logs, (line) => line.includes('GET /verify failed'))
      expect(verifyErrors(failing.logs)).toEqual([
        expect.stringContaining('non 2xx status code (503)'),
      ])
      expect(verifyErrors(spent.logs)).toEqual([])
    })
  })
})
