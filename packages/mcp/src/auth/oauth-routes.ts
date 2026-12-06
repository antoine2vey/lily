import { parseAuthorizationRequest } from '@lily/mcp/auth/authorization-request'
import { OAuthRepository } from '@lily/mcp/auth/oauth-repository'
import { OAuthService } from '@lily/mcp/auth/oauth-service'
import { refreshApiJwtIfNeeded } from '@lily/mcp/auth/resolve-user'
import { SCOPES_SUPPORTED } from '@lily/mcp/auth/scopes'
import { McpServerUrl } from '@lily/mcp/config'
import {
  RATE_LIMIT_POLICIES,
  rateLimitKey,
  rateLimitOutcome,
} from '@lily/mcp/rate-limit'
import { Array, DateTime, Duration, Effect, Layer, Schema } from 'effect'
import { HttpRouter, HttpServerRequest, HttpServerResponse } from 'effect/http'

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

export const ClientRegistrationBody = Schema.Struct({
  redirect_uris: Schema.NonEmptyArray(RedirectUri),
  client_name: Schema.optionalKey(Schema.String),
  client_uri: Schema.optionalKey(Schema.String),
  logo_uri: Schema.optionalKey(Schema.String),
  scope: Schema.optionalKey(Schema.String),
  grant_types: Schema.optionalKey(Schema.Array(Schema.String)),
  response_types: Schema.optionalKey(Schema.Array(Schema.String)),
  token_endpoint_auth_method: Schema.optionalKey(Schema.String),
})

const API_CATALOG_URL = 'https://withlily.app/.well-known/api-catalog'

const jsonResponse = (body: unknown, status = 200) =>
  HttpServerResponse.json(body, { status })

const errorResponse = (error: string, description: string, status = 400) =>
  HttpServerResponse.json({ error, error_description: description }, { status })

export const protectedResourceMetadata = (serverUrl: string) => ({
  resource: `${serverUrl}/mcp`,
  authorization_servers: [serverUrl],
  scopes_supported: SCOPES_SUPPORTED,
  bearer_methods_supported: ['header'],
  resource_name: 'Lily Plant Care',
})

const protectedResourceMetadataResponse = Effect.flatMap(
  McpServerUrl,
  (serverUrl) => HttpServerResponse.json(protectedResourceMetadata(serverUrl))
)

export const authorizationServerMetadata = (serverUrl: string) => ({
  issuer: serverUrl,
  authorization_endpoint: `${serverUrl}/oauth/authorize`,
  token_endpoint: `${serverUrl}/oauth/token`,
  registration_endpoint: `${serverUrl}/oauth/register`,
  revocation_endpoint: `${serverUrl}/oauth/revoke`,
  scopes_supported: SCOPES_SUPPORTED,
  response_types_supported: ['code'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  token_endpoint_auth_methods_supported: ['none'],
  code_challenge_methods_supported: ['S256'],
  client_id_metadata_document_supported: true,
})

export const mcpManifest = (serverUrl: string) => ({
  name: 'lily-plant-care',
  version: '1.0.0',
  protocol_version: '2025-03-26',
  mcp_endpoint: `${serverUrl}/mcp`,
  authentication: {
    type: 'oauth2',
    authorization_server: `${serverUrl}/.well-known/oauth-authorization-server`,
    protected_resource: `${serverUrl}/.well-known/oauth-protected-resource`,
  },
  capabilities: { tools: true, resources: true },
})

const parseFormBody = (request: HttpServerRequest.HttpServerRequest) =>
  Effect.gen(function* () {
    const body = yield* request.text
    return new URLSearchParams(body)
  })

const unreadableBody = () =>
  errorResponse('invalid_request', 'The request body could not be read')

export const OAuthRoutes = Layer.mergeAll(
  HttpRouter.add(
    'GET',
    '/.well-known/oauth-authorization-server',
    Effect.flatMap(McpServerUrl, (serverUrl) =>
      HttpServerResponse.json(authorizationServerMetadata(serverUrl))
    )
  ),

  HttpRouter.add(
    'GET',
    '/.well-known/mcp.json',
    Effect.flatMap(McpServerUrl, (serverUrl) =>
      HttpServerResponse.json(mcpManifest(serverUrl))
    )
  ),

  HttpRouter.add(
    'GET',
    '/.well-known/oauth-protected-resource',
    protectedResourceMetadataResponse
  ),
  // RFC 9728 §3.1 derives the metadata URL of the resource `<server>/mcp` by inserting the well-known
  // path before `/mcp`.
  HttpRouter.add(
    'GET',
    '/.well-known/oauth-protected-resource/mcp',
    protectedResourceMetadataResponse
  ),

  // RFC 9727 §5.1: each API domain publishes the well-known URI and redirects it to the canonical catalog.
  HttpRouter.add(
    '*',
    '/.well-known/api-catalog',
    HttpServerResponse.redirect(API_CATALOG_URL, {
      status: 308,
      headers: { Link: `<${API_CATALOG_URL}>; rel="api-catalog"` },
    })
  ),

  HttpRouter.add(
    'POST',
    '/oauth/register',
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      const repo = yield* OAuthRepository

      const policy = RATE_LIMIT_POLICIES.registration
      const { count, windowStart } = yield* repo.countAttempt(
        rateLimitKey(policy, request),
        policy.windowSeconds
      )
      const elapsed = DateTime.distance(windowStart, yield* DateTime.now)
      const { exceeded, headers } = rateLimitOutcome(
        policy,
        count,
        Math.max(
          1,
          Math.ceil(policy.windowSeconds - Duration.toSeconds(elapsed))
        )
      )
      if (exceeded) {
        return yield* HttpServerResponse.json(
          {
            error: 'invalid_request',
            error_description: 'Too many client registrations, try again later',
          },
          { status: 429, headers }
        )
      }

      return yield* Effect.gen(function* () {
        const body = yield* request.json
        const oauthService = yield* OAuthService

        const parsed = yield* Schema.decodeUnknownEffect(
          ClientRegistrationBody
        )(body)

        const client = yield* oauthService.registerClient(parsed)
        return yield* jsonResponse(client, 201)
      }).pipe(
        Effect.catchReason('HttpServerError', 'RequestParseError', () =>
          errorResponse(
            'invalid_request',
            'The registration request body is not JSON'
          )
        ),
        Effect.catchTag('SchemaError', () =>
          errorResponse('invalid_request', 'Invalid registration request body')
        ),
        Effect.map(HttpServerResponse.setHeaders(headers))
      )
    }).pipe(
      Effect.catchTag('SqlError', () =>
        errorResponse('server_error', 'An internal error occurred', 500)
      )
    )
  ),

  HttpRouter.add(
    'GET',
    '/oauth/authorize',
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      const serverUrl = yield* McpServerUrl
      const url = new URL(request.url, serverUrl)
      const params = url.searchParams
      yield* parseAuthorizationRequest(params)

      const consentUrl = new URL(`${serverUrl}/consent`)
      consentUrl.search = params.toString()

      return HttpServerResponse.redirect(consentUrl.toString(), {
        status: 302,
      })
    }).pipe(
      Effect.catchTags({
        OAuthError: (err) => errorResponse(err.error, err.error_description),
        SqlError: () =>
          errorResponse('server_error', 'An internal error occurred', 500),
      })
    )
  ),

  HttpRouter.add(
    'POST',
    '/oauth/token',
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      const form = yield* parseFormBody(request)
      const oauthService = yield* OAuthService

      const grantType = form.get('grant_type')

      if (grantType === 'authorization_code') {
        const code = form.get('code')
        const clientId = form.get('client_id')
        const codeVerifier = form.get('code_verifier')

        if (!code || !clientId || !codeVerifier) {
          return yield* errorResponse(
            'invalid_request',
            'Missing code, client_id, or code_verifier'
          )
        }

        const result = yield* oauthService.exchangeAuthorizationCode({
          code,
          clientId,
          codeVerifier,
        })

        return yield* jsonResponse(result)
      }

      if (grantType === 'refresh_token') {
        const refreshToken = form.get('refresh_token')
        const clientId = form.get('client_id')

        if (!refreshToken || !clientId) {
          return yield* errorResponse(
            'invalid_request',
            'Missing refresh_token or client_id'
          )
        }

        const result = yield* oauthService.refreshAccessToken({
          refreshToken,
          clientId,
        })

        // Proactively refresh the API JWT if it's stale
        yield* refreshApiJwtIfNeeded(result._userId).pipe(
          Effect.tapError((err) =>
            Effect.logWarning('JWT refresh failed', {
              error: err.message,
            })
          ),
          Effect.ignore
        )

        // Strip internal _userId before sending the OAuth response
        const { _userId: _, ...oauthResponse } = result
        return yield* jsonResponse(oauthResponse)
      }

      return yield* errorResponse(
        'unsupported_grant_type',
        'The requested grant type is not supported'
      )
    }).pipe(
      Effect.catchReason(
        'HttpServerError',
        'RequestParseError',
        unreadableBody
      ),
      Effect.catchTags({
        OAuthError: (err) => errorResponse(err.error, err.error_description),
        SqlError: () =>
          errorResponse('server_error', 'An internal error occurred', 500),
      })
    )
  ),

  HttpRouter.add(
    'POST',
    '/oauth/revoke',
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      const form = yield* parseFormBody(request)
      const oauthService = yield* OAuthService

      const tokenValue = form.get('token')
      if (!tokenValue) {
        return yield* errorResponse('invalid_request', 'Missing token')
      }

      const rawHint = form.get('token_type_hint')
      const tokenTypeHint =
        rawHint === 'access_token' || rawHint === 'refresh_token'
          ? rawHint
          : undefined

      yield* oauthService.revokeToken({
        token: tokenValue,
        ...(tokenTypeHint != null ? { token_type_hint: tokenTypeHint } : {}),
      })

      return HttpServerResponse.empty({ status: 200 })
    }).pipe(
      Effect.catchReason(
        'HttpServerError',
        'RequestParseError',
        unreadableBody
      ),
      Effect.catchTag('SqlError', () =>
        errorResponse('server_error', 'An internal error occurred', 500)
      )
    )
  )
)
