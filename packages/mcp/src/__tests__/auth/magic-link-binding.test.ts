import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import { signApiJwt } from '@lily/mcp/__tests__/mocks/api-jwt'
import type { IApiClient } from '@lily/mcp/api-client'
import { ClientMetadata } from '@lily/mcp/auth/client-metadata'
import { confirmHandler } from '@lily/mcp/auth/confirm'
import {
  type AuthorizationCode,
  type OAuthClient,
  OAuthRepository,
} from '@lily/mcp/auth/oauth-repository'
import { OAuthServiceLive } from '@lily/mcp/auth/oauth-service'
import { verifyHandler } from '@lily/mcp/auth/verify'
import { ExternalServiceError } from '@lily/shared'
import { ConfigProvider, Effect, Layer, Option } from 'effect'
import { Cookies, HttpServerRequest, HttpServerResponse } from 'effect/http'
import { describe, expect, it } from 'vitest'

const SERVER_URL = 'http://localhost:3001'
const REDIRECT_URI = 'https://client.example/callback'

const client: OAuthClient = {
  client_id: 'client-1',
  redirect_uris: [REDIRECT_URI],
}

const authorizationParams = {
  client_id: client.client_id,
  redirect_uri: REDIRECT_URI,
  code_challenge: 'challenge-1',
  code_challenge_method: 'S256',
  state: 'state-1',
  scope: 'plants:read',
  resource: `${SERVER_URL}/mcp`,
}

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
  sendFails = Option.none<ExternalServiceError>(),
} = {}) => {
  const magicLinks: Array<SendMagicLinkParams> = []
  const serviceTokenCalls: Array<IssueServiceTokenParams> = []
  const authCodes: AuthorizationCode[] = []
  const issued: string[] = []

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
            Effect.sync(() => {
              authCodes.push(code)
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
              return { message: 'sent' }
            }),
          onSome: Effect.fail,
        }),
      issueServiceToken: (params) =>
        Effect.promise(async () => {
          serviceTokenCalls.push(params)
          const accessToken = await signApiJwt({
            email,
            scopes: signs(params.scopes),
          })
          issued.push(accessToken)
          return { ...authResponse, accessToken }
        }),
    }),
    ConfigProvider.layer(
      ConfigProvider.fromUnknown({
        MCP_SERVER_URL: SERVER_URL,
        SERVICE_TOKEN_SECRET: 'test-service-secret',
      })
    )
  )

  const run = (
    handler: typeof confirmHandler | typeof verifyHandler,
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
      confirmHandler,
      new Request(`${SERVER_URL}/confirm?${new URLSearchParams(params)}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          ...headers,
        },
        body: new URLSearchParams({ email, ...form }).toString(),
      })
    )

  const verify = (url: string, cookie?: string) =>
    run(verifyHandler, new Request(url, { headers: cookie ? { cookie } : {} }))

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

  return {
    magicLinks,
    serviceTokenCalls,
    authCodes,
    issued,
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
        'Too many sign-in links were requested. Wait a few minutes, then try again.',
      ],
      [
        'fr',
        'Trop de liens de connexion ont été demandés. Patientez quelques minutes, puis réessayez.',
      ],
    ])(
      'answers 429 with a sentence in %s when the API refuses another link',
      async (language, sentence) => {
        const harness = makeHarness({
          sendFails: Option.some(apiFailure(429)),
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
        expect(setCookieHeaders(response)).toEqual([])
      }
    )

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
})
