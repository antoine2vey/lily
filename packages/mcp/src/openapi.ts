import {
  Decision,
  protectedResourceMetadataUrl,
  wwwAuthenticate,
} from '@lily/mcp/auth/challenge'
import {
  authorizationServerMetadata,
  ClientRegistrationBody,
  mcpManifest,
  protectedResourceMetadata,
} from '@lily/mcp/auth/oauth-routes'
import { McpServerUrl } from '@lily/mcp/config'
import { PROBLEM_CONTENT_TYPE, PROBLEMS } from '@lily/mcp/problem'
import {
  RATE_LIMIT_POLICIES,
  RATE_LIMITED_ROUTES,
  type RateLimitPolicy,
} from '@lily/mcp/rate-limit'
import {
  FIXED_RESOURCES,
  RESOURCE_TEMPLATES,
} from '@lily/mcp/resources/registry'
import { serverCard } from '@lily/mcp/server-card'
import { TOOL_SCOPES } from '@lily/mcp/tools/scopes'
import { SCOPE_DESCRIPTIONS, SCOPES_SUPPORTED } from '@lily/shared/auth'
import { Array, Effect, pipe, Record, Schema, String } from 'effect'
import { HttpRouter, HttpServerResponse } from 'effect/http'
import registryEntry from '../server.json' with { type: 'json' }

const MCP_TRANSPORT_SPEC =
  'https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#streamable-http'

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })

const json = (schema: object) => ({ 'application/json': { schema } })

const jsonExample = (schema: object, example: object) => ({
  'application/json': { schema, example },
})

const uri = { type: 'string', format: 'uri' } as const

const strings = (items: object = { type: 'string' }) => ({
  type: 'array',
  items,
})

const form = (schema: object) => ({
  'application/x-www-form-urlencoded': { schema },
})

const oauthError = (description: string, codes: readonly string[]) => ({
  description,
  content: json({
    type: 'object',
    allOf: [ref('OAuthError')],
    required: ['error', 'error_description'],
    properties: { error: { enum: codes } },
  }),
})

const serverError = { $ref: '#/components/responses/ServerError' }

const problemContent = { [PROBLEM_CONTENT_TYPE]: { schema: ref('Problem') } }

const problem = (description: string) => ({
  description,
  content: problemContent,
})

const toolScopeTable = pipe(
  Record.toEntries(TOOL_SCOPES),
  Array.map(([tool, scope]) => `| \`${tool}\` | \`${scope}\` |`),
  Array.join('\n')
)

const bearerChallenge = (serverUrl: string) => ({
  ...problem(
    'The request has no bearer token (`unauthorized`), or its token is unknown, expired or revoked, or the Lily session behind it ended (`invalid_token`). The challenge names the protected resource metadata, where the OAuth flow starts, and for `invalid_token` it adds `error` and `error_description`.'
  ),
  headers: {
    'WWW-Authenticate': {
      schema: { type: 'string' },
      example: `Bearer resource_metadata="${protectedResourceMetadataUrl(serverUrl)}"`,
    },
  },
})

const scopeChallenge = (serverUrl: string) => ({
  ...problem(
    'Either the token lacks the scope that a `tools/call` or `resources/read` needs (`insufficient_scope`, with the `WWW-Authenticate` challenge), or the request carries an `Origin` header that the server does not allow (`forbidden`, without it).'
  ),
  headers: {
    'WWW-Authenticate': {
      description:
        'Sent with `insufficient_scope`. `scope` lists every scope the connection needs.',
      schema: { type: 'string' },
      example: wwwAuthenticate(
        Decision.Challenge403({
          scope: ['plants:read', 'plants:write'],
          description:
            'The care_plant tool needs the plants:write scope, which this connection was not granted.',
        }),
        protectedResourceMetadataUrl(serverUrl)
      ),
    },
  },
})

const RATE_LIMIT_DRAFT =
  'https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/'

const rateLimitHeaders = (policy: RateLimitPolicy) => ({
  'RateLimit-Policy': {
    description: `The quota policy, a structured field list (${RATE_LIMIT_DRAFT}, §2): \`q\` requests per \`w\` seconds for each client address.`,
    schema: { type: 'string' },
    example: `"${policy.name}";q=${policy.quota};w=${policy.windowSeconds}`,
  },
  RateLimit: {
    description: `What is left of the quota (${RATE_LIMIT_DRAFT}, §3): \`a\` requests in the next \`w\` seconds.`,
    schema: { type: 'string' },
    example: `"${policy.name}";a=${policy.quota - 1};w=${policy.windowSeconds}`,
  },
})

const retryAfter = {
  'Retry-After': {
    description: 'Seconds until the window ends and the quota is restored.',
    schema: { type: 'integer', minimum: 0 },
  },
}

interface ResponseDoc {
  readonly headers?: object
  readonly [field: string]: unknown
}

interface OperationDoc {
  readonly description: string
  readonly responses: Record<string, ResponseDoc>
  readonly [field: string]: unknown
}

const tooManyRequests: ResponseDoc = problem(
  'Too many requests from this address in the window.'
)

const withRateLimit = (
  operation: OperationDoc,
  policy: RateLimitPolicy,
  method: string
): OperationDoc => ({
  ...operation,
  description: `${operation.description}

Rate limit: ${policy.quota} requests per ${policy.windowSeconds} seconds for each client address, as the policy \`${policy.name}\`.${method === 'get' ? ' A HEAD request to this path is served and counted like a GET.' : ''} A 2xx or 4xx response carries \`RateLimit\` and \`RateLimit-Policy\`, and a 429 carries \`Retry-After\`.`,
  responses: Record.map(
    {
      ...operation.responses,
      '429': operation.responses['429'] ?? tooManyRequests,
    },
    (response, status) =>
      String.startsWith('2')(status) || String.startsWith('4')(status)
        ? {
            ...response,
            headers: {
              ...response.headers,
              ...rateLimitHeaders(policy),
              ...(status === '429' ? retryAfter : {}),
            },
          }
        : response
  ),
})

const documentRateLimits = (
  paths: Record<string, Record<string, OperationDoc>>
) =>
  Array.reduce(RATE_LIMITED_ROUTES, paths, (documented, route) => {
    const method = String.toLowerCase(route.method)
    const item = documented[route.path] ?? {}
    const operation = item[method]
    return operation === undefined
      ? documented
      : {
          ...documented,
          [route.path]: {
            ...item,
            [method]: withRateLimit(
              operation,
              RATE_LIMIT_POLICIES[route.policy],
              method
            ),
          },
        }
  })

const metadataOperation = (
  operationId: string,
  summary: string,
  description: string,
  schema: string,
  example: object
) => ({
  get: {
    operationId,
    tags: ['discovery'],
    summary,
    description,
    responses: {
      '200': {
        description: summary,
        content: jsonExample(ref(schema), example),
      },
    },
  },
})

const documentFetch = RATE_LIMIT_POLICIES.documentFetch

export const openApiDocument = (serverUrl: string) => {
  const oauth = authorizationServerMetadata(serverUrl)
  return {
    openapi: '3.1.1',
    info: {
      title: `${registryEntry.title} MCP server`,
      version: registryEntry.version,
      summary: registryEntry.description,
      description: `Lily has no REST API. Its programmatic interface is the Model Context Protocol server at ${serverUrl}/mcp, behind the OAuth 2.1 authorization server on the same host. This document describes that HTTP surface. The tools, their arguments and results are listed by the MCP \`tools/list\` method. Setup guides for MCP clients: ${registryEntry.websiteUrl}

Errors from \`/oauth/*\` are OAuth 2.0 errors (RFC 6749 §5.2): \`{"error", "error_description"}\`. Every other error that an agent receives, a path that does not exist included, is an RFC 9457 problem (\`application/problem+json\`, schema \`Problem\`). Its \`code\` names the problem for a program and \`hint\` says what to do next. A JSON-RPC error from \`/mcp\` keeps the JSON-RPC shape. The browser sign-in pages (\`/consent\`, \`/confirm\`, \`/verify\`) answer in their own format.

Versions and deprecation: the MCP protocol version is agreed at \`initialize\` and sent back in the \`MCP-Protocol-Version\` header. A tool, scope or endpoint is removed only after at least 30 days of notice. During that time, the responses it affects carry \`Deprecation\` (RFC 9745), \`Sunset\` (RFC 8594) and \`Link\` with \`rel="deprecation"\` to ${registryEntry.websiteUrl}. Nothing is deprecated today.`,
    },
    externalDocs: {
      description: 'Lily MCP server guide',
      url: registryEntry.websiteUrl,
    },
    servers: [{ url: serverUrl }],
    tags: [
      { name: 'mcp', description: 'The MCP endpoint (Streamable HTTP)' },
      { name: 'oauth', description: 'OAuth 2.1 authorization server' },
      { name: 'discovery', description: 'Metadata and health' },
    ],
    paths: documentRateLimits({
      '/mcp': {
        post: {
          operationId: 'sendMcpMessage',
          tags: ['mcp'],
          summary: 'Send a JSON-RPC message to the MCP server',
          description: `MCP over Streamable HTTP. Send \`initialize\` first, without an \`Mcp-Session-Id\`. The response carries the session id, and every later message must send it back. Send \`Accept: application/json, text/event-stream\`.

Every message needs a valid access token from this server's OAuth flow, \`initialize\` and \`tools/list\` included. A token that is unknown, expired or revoked, or whose Lily session ended, gets a 401 whose challenge says \`error="invalid_token"\`.

The scope a call needs depends on the tool, and the server checks it before the tool runs. A \`tools/call\` or \`resources/read\` that the token's scopes do not cover gets a 403 whose challenge says \`error="insufficient_scope"\` and lists in \`scope\` every scope the connection needs: the ones it holds and the missing one. Authorize again with that list, then send the call again. A client whose metadata document or registered redirect URI is on \`chatgpt.com\` gets the same challenge for a tool in the 200 result instead, as \`_meta["mcp/www_authenticate"]\` next to \`isError: true\`. In a batch, one message refused with a 401 or 403 refuses the whole batch and no message runs. A refusal that travels in a tool result leaves the other messages of the batch to run.

Reading a plant resource needs \`${RESOURCE_TEMPLATES.plant.scope}\`, and the care schedule resource needs \`${FIXED_RESOURCES['care-schedule'].scope}\`. \`tools/list\` returns every tool whatever the scopes, each with its scope in \`_meta.securitySchemes\`. It leaves out only a tool that needs a client feature the session lacks, such as \`identify_plant\` for a client that passes no file links. \`x-mcp-tool-scopes\` holds the same table as this one.

| Tool | Scope |
|---|---|
${toolScopeTable}`,
          externalDocs: {
            description: 'MCP Streamable HTTP transport',
            url: MCP_TRANSPORT_SPEC,
          },
          'x-mcp-tool-scopes': TOOL_SCOPES,
          security: [{ oauth2: [] }],
          parameters: [
            {
              name: 'Mcp-Session-Id',
              in: 'header',
              required: false,
              description:
                'The session id from the `initialize` response. Required on every message after `initialize`.',
              schema: { type: 'string' },
            },
            {
              name: 'MCP-Protocol-Version',
              in: 'header',
              required: false,
              description: 'The protocol version negotiated at `initialize`.',
              schema: {
                type: 'string',
                enum: ['2025-06-18', '2025-03-26', '2024-11-05'],
              },
            },
          ],
          requestBody: {
            required: true,
            content: json({
              oneOf: [
                ref('JsonRpcMessage'),
                {
                  type: 'array',
                  minItems: 1,
                  items: ref('JsonRpcMessage'),
                  description:
                    'A batch, accepted only in a session that negotiated protocol 2025-03-26.',
                },
              ],
            }),
          },
          responses: {
            '200': {
              description:
                'The JSON-RPC response. When the server sends notifications before the result, the body is a server-sent event stream with one JSON-RPC message per event.',
              headers: {
                'Mcp-Session-Id': {
                  description: 'Set on the `initialize` response.',
                  schema: { type: 'string' },
                },
              },
              content: {
                ...json(ref('JsonRpcMessage')),
                'text/event-stream': { schema: { type: 'string' } },
              },
            },
            '202': {
              description: 'The message was a notification or a response.',
            },
            '400': {
              description:
                'The message is not admitted: no `Mcp-Session-Id` after `initialize`, an unsupported `MCP-Protocol-Version`, or a batch outside protocol 2025-03-26. The body is a JSON-RPC error, or a problem when the transport answers without one.',
              content: {
                ...json(ref('JsonRpcMessage')),
                ...problemContent,
              },
            },
            '401': bearerChallenge(serverUrl),
            '403': scopeChallenge(serverUrl),
            '404': problem(
              'The `Mcp-Session-Id` is unknown, for example after a server restart. Send `initialize` again.'
            ),
            '406': problem(
              'The `Accept` header does not list both `application/json` and `text/event-stream`.'
            ),
            '415': problem('The body is not `application/json`.'),
            '500': problem('The server could not complete the request.'),
          },
        },
        get: {
          operationId: 'probeMcpEndpoint',
          tags: ['mcp'],
          summary: 'Check that the MCP endpoint accepts the bearer token',
          description:
            'Answers 200 with an empty body to a request that carries a valid access token. The server opens no event stream on GET.',
          security: [{ oauth2: [] }],
          responses: {
            '200': { description: 'The request carried a valid access token.' },
            '401': bearerChallenge(serverUrl),
          },
        },
      },
      '/oauth/register': {
        post: {
          operationId: 'registerClient',
          tags: ['oauth'],
          summary: 'Register an OAuth client (RFC 7591)',
          description:
            'Open dynamic client registration. Clients are public: no client secret is issued, and the token endpoint takes `client_id` alone.',
          requestBody: {
            required: true,
            content: json(
              Schema.toJsonSchemaDocument(ClientRegistrationBody).schema
            ),
          },
          responses: {
            '201': {
              description:
                'The registered client: the request fields, with `client_id` and `client_id_issued_at` added.',
              content: json(ref('RegisteredClient')),
            },
            '400': oauthError(
              'The body is not JSON, or not a valid registration request.',
              ['invalid_request']
            ),
            '429': oauthError(
              'Too many registrations from this address in the window.',
              ['invalid_request']
            ),
            '500': serverError,
          },
        },
      },
      '/oauth/authorize': {
        get: {
          operationId: 'authorize',
          tags: ['oauth'],
          summary: 'Start the authorization code flow',
          description:
            "Opened in the user's browser. A valid request redirects to the sign-in page, which lists the scopes the authorization grants. The user enters an email address and confirms with a magic link, which creates a Lily account for an address that has none. The server then redirects to `redirect_uri` with `code` and `state`. A parameter sent more than once fails with `invalid_request`, except `resource`.",
          parameters: [
            {
              name: 'client_id',
              in: 'query',
              required: true,
              description:
                'The `client_id` that registration returned, or the https URL of a client ID metadata document (draft-ietf-oauth-client-id-metadata-document). The server fetches that document and accepts only the redirect URIs it lists.',
              schema: { type: 'string' },
            },
            {
              name: 'redirect_uri',
              in: 'query',
              required: true,
              description:
                'One of the redirect URIs the client registered, or that its metadata document lists.',
              schema: { type: 'string' },
            },
            {
              name: 'code_challenge',
              in: 'query',
              required: true,
              description: 'BASE64URL(SHA-256(code_verifier)).',
              schema: { type: 'string' },
            },
            {
              name: 'code_challenge_method',
              in: 'query',
              required: false,
              schema: { type: 'string', enum: ['S256'], default: 'S256' },
            },
            {
              name: 'scope',
              in: 'query',
              required: false,
              description:
                'Space-separated scopes. Without it, the connection gets every scope.',
              schema: { type: 'string' },
            },
            {
              name: 'state',
              in: 'query',
              required: false,
              schema: { type: 'string' },
            },
            {
              name: 'resource',
              in: 'query',
              required: false,
              description:
                'The resource indicator (RFC 8707). It may repeat, and each value must name this server.',
              schema: { type: 'string', example: `${serverUrl}/mcp` },
            },
            {
              name: 'response_type',
              in: 'query',
              required: true,
              description:
                'The server issues authorization codes only. Without it the request fails with `invalid_request`, and any other value with `unsupported_response_type`.',
              schema: { type: 'string', enum: ['code'] },
            },
          ],
          responses: {
            '302': {
              description: 'Redirect to the sign-in page.',
              headers: {
                Location: { schema: { type: 'string', format: 'uri' } },
              },
            },
            '400': oauthError('The authorization request is invalid.', [
              'invalid_request',
              'invalid_client',
              'invalid_scope',
              'invalid_target',
              'unsupported_response_type',
            ]),
            '429': {
              ...oauthError(
                `Too many client metadata document fetches from this address: ${documentFetch.quota} per ${documentFetch.windowSeconds} seconds, as the policy \`${documentFetch.name}\`. Only a fetch counts, not a document served from the cache.`,
                ['temporarily_unavailable']
              ),
              headers: { ...rateLimitHeaders(documentFetch), ...retryAfter },
            },
            '500': serverError,
          },
        },
      },
      '/oauth/token': {
        post: {
          operationId: 'requestToken',
          tags: ['oauth'],
          summary: 'Exchange an authorization code or a refresh token',
          description:
            'Each refresh rotates the refresh token: the old one stops working.',
          requestBody: {
            required: true,
            content: form({
              oneOf: [
                {
                  type: 'object',
                  required: [
                    'grant_type',
                    'code',
                    'client_id',
                    'code_verifier',
                  ],
                  properties: {
                    grant_type: { const: 'authorization_code' },
                    code: { type: 'string' },
                    client_id: { type: 'string' },
                    code_verifier: { type: 'string' },
                  },
                },
                {
                  type: 'object',
                  required: ['grant_type', 'refresh_token', 'client_id'],
                  properties: {
                    grant_type: { const: 'refresh_token' },
                    refresh_token: { type: 'string' },
                    client_id: { type: 'string' },
                  },
                },
              ],
            }),
          },
          responses: {
            '200': {
              description: 'A new access token and refresh token.',
              content: json(ref('TokenResponse')),
            },
            '400': oauthError(
              'The grant is missing, invalid or expired, or a field was sent more than once.',
              ['invalid_request', 'invalid_grant', 'unsupported_grant_type']
            ),
            '500': serverError,
          },
        },
      },
      '/oauth/revoke': {
        post: {
          operationId: 'revokeToken',
          tags: ['oauth'],
          summary: 'Revoke an access token or a refresh token (RFC 7009)',
          description:
            'Revoking a refresh token, even one a refresh already replaced, ends its connection: every access and refresh token of that user and client. Revoking only the access token leaves the refresh token valid.',
          requestBody: {
            required: true,
            content: form({
              type: 'object',
              required: ['token'],
              properties: {
                token: { type: 'string' },
                token_type_hint: {
                  type: 'string',
                  description:
                    'Optional. The token is revoked as either kind, whatever the hint says.',
                  enum: ['access_token', 'refresh_token'],
                },
              },
            }),
          },
          responses: {
            '200': {
              description:
                'The token is revoked, or was unknown. The body is empty.',
            },
            '400': oauthError(
              'The `token` field is missing or was sent more than once.',
              ['invalid_request']
            ),
            '500': serverError,
          },
        },
      },
      '/.well-known/oauth-protected-resource/mcp': metadataOperation(
        'getProtectedResourceMetadata',
        'OAuth 2.0 protected resource metadata (RFC 9728) of the MCP endpoint, with the supported scopes',
        'The URL that RFC 9728 §3.1 derives from the resource `/mcp`. Start here to find the authorization server and the scopes.',
        'ProtectedResourceMetadata',
        protectedResourceMetadata(serverUrl)
      ),
      '/.well-known/oauth-protected-resource': metadataOperation(
        'getProtectedResourceMetadataByChallenge',
        'The same protected resource metadata, at the URL the 401 challenge names',
        'The same document as `/.well-known/oauth-protected-resource/mcp`, at the URL that the `WWW-Authenticate` challenge of `/mcp` names.',
        'ProtectedResourceMetadata',
        protectedResourceMetadata(serverUrl)
      ),
      '/.well-known/oauth-authorization-server': metadataOperation(
        'getAuthorizationServerMetadata',
        'OAuth 2.0 authorization server metadata (RFC 8414)',
        'The endpoints, grant types, PKCE methods and scopes of the authorization server.',
        'AuthorizationServerMetadata',
        oauth
      ),
      '/.well-known/mcp.json': metadataOperation(
        'getMcpManifest',
        'MCP endpoint and authentication manifest',
        'Names the MCP endpoint and the two OAuth metadata documents.',
        'McpManifest',
        mcpManifest(serverUrl)
      ),
      '/mcp/server-card': {
        get: {
          operationId: 'getServerCard',
          tags: ['discovery'],
          summary: 'MCP server card (modelcontextprotocol/ext-server-card)',
          description:
            'The registry entry of the server with its endpoint. It needs no bearer token, answers any origin, and supports `If-None-Match`.',
          responses: {
            '200': {
              description: 'The server card',
              content: {
                'application/mcp-server-card+json': {
                  schema: ref('ServerCard'),
                  example: serverCard(`${serverUrl}/mcp`),
                },
              },
            },
            '304': { description: 'The card matches If-None-Match' },
          },
        },
      },
      '/.well-known/api-catalog': {
        get: {
          operationId: 'getApiCatalog',
          tags: ['discovery'],
          summary: 'Redirect to the API catalog (RFC 9727) on withlily.app',
          description:
            'Answers 308 with no body. The catalog at the `Location` URL is an RFC 9264 linkset (`application/linkset+json`).',
          responses: { '308': { $ref: '#/components/responses/ApiCatalog' } },
        },
        head: {
          operationId: 'headApiCatalog',
          tags: ['discovery'],
          summary: 'Redirect to the API catalog (RFC 9727) on withlily.app',
          description:
            'The same redirect as GET, with the `Link` header that names the catalog.',
          responses: { '308': { $ref: '#/components/responses/ApiCatalog' } },
        },
      },
      '/openapi.json': {
        get: {
          operationId: 'getOpenApiDocument',
          tags: ['discovery'],
          summary: 'This document',
          description:
            'This OpenAPI 3.1 description of the server. https://withlily.app/openapi.json redirects here.',
          responses: {
            '200': {
              description: 'The OpenAPI 3.1 document.',
              content: json(ref('OpenApiDocument')),
            },
          },
        },
      },
      '/health': {
        get: {
          operationId: 'getHealth',
          tags: ['discovery'],
          summary: 'Liveness check',
          description: 'Answers 200 while the server runs.',
          responses: {
            '200': {
              description: 'The server is up.',
              content: json({
                type: 'object',
                required: ['status', 'service'],
                properties: {
                  status: { const: 'ok' },
                  service: { const: 'lily-mcp' },
                },
              }),
            },
          },
        },
      },
    }),
    components: {
      securitySchemes: {
        oauth2: {
          type: 'oauth2',
          description: `OAuth 2.1 authorization code flow. PKCE with S256 is required. A client uses the https URL of its client ID metadata document as its client ID, or registers dynamically (RFC 7591) at ${oauth.registration_endpoint}. Clients use no client secret. Authorization server metadata (RFC 8414): ${serverUrl}/.well-known/oauth-authorization-server.`,
          flows: {
            authorizationCode: {
              authorizationUrl: oauth.authorization_endpoint,
              tokenUrl: oauth.token_endpoint,
              refreshUrl: oauth.token_endpoint,
              scopes: SCOPE_DESCRIPTIONS,
            },
          },
        },
      },
      responses: {
        ServerError: oauthError('The server could not complete the request.', [
          'server_error',
        ]),
        ApiCatalog: {
          description: 'Permanent redirect to the canonical catalog.',
          headers: {
            Location: { schema: { type: 'string', format: 'uri' } },
            Link: { schema: { type: 'string' } },
          },
        },
      },
      schemas: {
        ProtectedResourceMetadata: {
          type: 'object',
          description: 'OAuth 2.0 protected resource metadata (RFC 9728 §2).',
          required: Record.keys(protectedResourceMetadata(serverUrl)),
          properties: {
            resource: uri,
            authorization_servers: strings(uri),
            scopes_supported: strings({ enum: SCOPES_SUPPORTED }),
            bearer_methods_supported: strings({ const: 'header' }),
            resource_name: { type: 'string' },
          },
        },
        AuthorizationServerMetadata: {
          type: 'object',
          description: 'OAuth 2.0 authorization server metadata (RFC 8414 §2).',
          required: Record.keys(oauth),
          properties: {
            issuer: uri,
            authorization_endpoint: uri,
            token_endpoint: uri,
            registration_endpoint: uri,
            revocation_endpoint: uri,
            scopes_supported: strings({ enum: SCOPES_SUPPORTED }),
            response_types_supported: strings({ const: 'code' }),
            grant_types_supported: strings({
              enum: ['authorization_code', 'refresh_token'],
            }),
            token_endpoint_auth_methods_supported: strings({ const: 'none' }),
            code_challenge_methods_supported: strings({ const: 'S256' }),
            client_id_metadata_document_supported: { const: true },
            authorization_response_iss_parameter_supported: { const: true },
          },
        },
        McpManifest: {
          type: 'object',
          description: 'Where the MCP endpoint is and how a client signs in.',
          required: Record.keys(mcpManifest(serverUrl)),
          properties: {
            name: { type: 'string' },
            version: { type: 'string' },
            protocol_version: { type: 'string' },
            mcp_endpoint: uri,
            authentication: {
              type: 'object',
              required: ['type', 'authorization_server', 'protected_resource'],
              properties: {
                type: { const: 'oauth2' },
                authorization_server: uri,
                protected_resource: uri,
              },
            },
            capabilities: {
              type: 'object',
              required: ['tools', 'resources'],
              properties: {
                tools: { type: 'boolean' },
                resources: { type: 'boolean' },
              },
            },
          },
        },
        ServerCard: {
          type: 'object',
          description:
            'The MCP server card: the fields of the ext-server-card schema that this server fills.',
          required: Record.keys(serverCard(`${serverUrl}/mcp`)),
          properties: {
            $schema: uri,
            name: { type: 'string' },
            title: { type: 'string' },
            description: { type: 'string', maxLength: 100 },
            version: { type: 'string' },
            websiteUrl: uri,
            repository: {
              type: 'object',
              required: ['url', 'source'],
              properties: {
                url: uri,
                source: { type: 'string' },
                subfolder: { type: 'string' },
              },
            },
            remotes: {
              type: 'array',
              items: {
                type: 'object',
                required: ['type', 'url'],
                properties: {
                  type: { const: 'streamable-http' },
                  url: uri,
                },
              },
            },
            icons: {
              type: 'array',
              items: {
                type: 'object',
                required: ['src'],
                properties: {
                  src: uri,
                  mimeType: { type: 'string' },
                  sizes: strings(),
                },
              },
            },
          },
        },
        OpenApiDocument: {
          type: 'object',
          description: 'An OpenAPI 3.1 document.',
          required: ['openapi', 'info', 'paths'],
          properties: {
            openapi: { type: 'string', pattern: '^3\\.1\\.' },
            info: {
              type: 'object',
              required: ['title', 'version'],
              properties: {
                title: { type: 'string' },
                version: { type: 'string' },
                summary: { type: 'string' },
                description: { type: 'string' },
              },
            },
            externalDocs: { type: 'object' },
            servers: { type: 'array', items: { type: 'object' } },
            tags: { type: 'array', items: { type: 'object' } },
            paths: { type: 'object' },
            components: { type: 'object' },
          },
        },
        Problem: {
          type: 'object',
          description:
            'Problem details (RFC 9457). `code` and `hint` are extension members.',
          required: ['type', 'title', 'status', 'detail', 'code', 'hint'],
          properties: {
            type: { const: 'about:blank' },
            title: {
              type: 'string',
              description: 'The HTTP status phrase.',
            },
            status: { type: 'integer' },
            detail: { type: 'string' },
            code: {
              type: 'string',
              enum: Record.keys(PROBLEMS),
              description: 'A stable code for the problem.',
            },
            hint: { type: 'string', description: 'What to do next.' },
          },
        },
        OAuthError: {
          type: 'object',
          required: ['error', 'error_description'],
          properties: {
            error: { type: 'string' },
            error_description: { type: 'string' },
          },
        },
        TokenResponse: {
          type: 'object',
          required: [
            'access_token',
            'token_type',
            'expires_in',
            'scope',
            'refresh_token',
          ],
          properties: {
            access_token: { type: 'string' },
            token_type: { const: 'Bearer' },
            expires_in: {
              type: 'integer',
              description: 'Seconds until the access token expires.',
            },
            scope: {
              type: 'string',
              description: 'The granted scopes, space-separated.',
            },
            refresh_token: { type: 'string' },
          },
        },
        RegisteredClient: {
          type: 'object',
          required: ['client_id', 'client_id_issued_at', 'redirect_uris'],
          properties: {
            client_id: { type: 'string' },
            client_id_issued_at: {
              type: 'integer',
              description: 'Seconds since the Unix epoch.',
            },
            redirect_uris: { type: 'array', items: { type: 'string' } },
          },
        },
        JsonRpcMessage: {
          type: 'object',
          description:
            'A JSON-RPC 2.0 request, notification or response. The MCP specification defines the methods and their params.',
          required: ['jsonrpc'],
          properties: {
            jsonrpc: { const: '2.0' },
            id: {
              type: ['string', 'integer', 'null'],
              description:
                'Null only in an error response to a message whose id could not be read.',
            },
            method: { type: 'string' },
            params: { type: 'object' },
            result: { type: 'object' },
            error: {
              type: 'object',
              required: ['code', 'message'],
              properties: {
                code: { type: 'integer' },
                message: { type: 'string' },
                data: {},
              },
            },
          },
        },
      },
    },
  }
}

export const OpenApiRoute = HttpRouter.add(
  'GET',
  '/openapi.json',
  Effect.flatMap(McpServerUrl, (serverUrl) =>
    HttpServerResponse.json(openApiDocument(serverUrl))
  )
)
