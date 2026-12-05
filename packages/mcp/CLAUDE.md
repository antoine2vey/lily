# packages/mcp

The Model Context Protocol server that lets an AI client such as ChatGPT read and change a user's Lily account. Bun runs it as one HTTP server with the `effect/ai` `McpServer` on `/mcp` and its own OAuth 2.1 authorization server next to it. It is a client of the API, not a part of it. Every plant, care and knowledge operation is an HTTP call to `@lily/api`. Through `@lily/db` it touches only its own OAuth tables and the API's `rate_limits` table, where `/oauth/register` counts registrations per client IP.

## Commands

Run every command from the monorepo root.

| Command | What it does |
|---|---|
| `bun run --filter=@lily/mcp dev` | Watch mode on `MCP_PORT`, default 3001 |
| `bun run --filter=@lily/mcp test` | Vitest over `src/__tests__/` |
| `bun run --filter=@lily/mcp tsc` | Typecheck |
| `bun run --filter=@lily/mcp lint` | Biome |
| `cd packages/mcp && mcp-publisher publish` | Publishes `server.json` to the Official MCP Registry as `io.github.antoine2vey/lily`. Run `mcp-publisher login github` as antoine2vey first, and raise `version` in `server.json`, because the registry refuses a version it already holds. `mcp-publisher validate` checks the file without publishing. Install the CLI with `brew install mcp-publisher` |

## Layout

- `src/index.ts` composes the server. `src/middleware.ts` holds its one global middleware, which runs CORS, then the security headers, then the endpoint guard, so a preflight skips auth and a 401 carries the CORS headers. The guard answers a request without a bearer with a 401 whose `WWW-Authenticate` points at the protected-resource metadata, which starts the OAuth flow. It answers `GET /mcp` with 200, because ChatGPT probes it before `tools/call` and stops on the 405 that `McpServer.layerHttp` registers for GET.
- `src/server-card.ts` serves the MCP Server Card (the experimental `modelcontextprotocol/ext-server-card`) at `GET /mcp/server-card`, the location that spec reserves next to the MCP endpoint. The card is `server.json` with the card `$schema` and the `MCP_SERVER_URL` endpoint, so a change to the registry entry changes the card. Its middleware wraps the global one from outside and answers only `GET` and `OPTIONS` on that exact path, without a bearer and with `Access-Control-Allow-Origin: *`, as the spec requires. Every other path under `/mcp`, `/mcp/server-card/x` included, still goes through the allowlist CORS and the guard.
- `src/api-client.ts` is the only code that calls the API. `ApiClientLive` reads `API_BASE_URL` and `SERVICE_TOKEN_SECRET`. Tool calls go through `authedClient` with the user's API JWT, and login calls through `internalClient` with `X-Service-Secret`. A request times out after 15 seconds and a knowledge query after 45, which outlasts the API's own embedding deadline.
- `src/tools/` has one file per tool with its `<name>Effect`. `src/tools/definitions.ts` declares each tool's parameters, and `src/tools/handlers.ts` registers each one with the scope it needs. A new tool needs all three, plus an export from `src/tools/index.ts`.
- `src/auth/oauth-routes.ts` serves the protected resource metadata (RFC 9728) at `/.well-known/oauth-protected-resource/mcp`, the URL that RFC 9728 derives from the resource `<server>/mcp`, and at the bare `/.well-known/oauth-protected-resource` that the 401 challenge names. Both carry `scopes_supported`, and `withlily.app/.well-known/api-catalog` links to the first. `/.well-known/api-catalog` on this server answers 308 to that catalog, as RFC 9727 §5.1 recommends for each API domain.
- `src/auth/` is the OAuth 2.1 authorization server, with dynamic client registration, PKCE with S256 only, magic-link login and token rotation. `provideAuth(scope)` in `src/auth/resolve-user.ts` turns the bearer into `CurrentJwt` and `CurrentUserId`, rejects a connection that lacks the scope, and refreshes an expired API JWT. Wrap every handler that calls the API in it. `packages/web/public/auth.md` walks agents through this flow, so a change to a path, lifetime, limit or error code here updates it.
- `src/auth/consent.ts`, `src/auth/confirm.ts` and `/oauth/authorize` all validate the request with `parseAuthorizationRequest` from `src/auth/authorization-request.ts`. Registration is open, so the consent page shows nothing a client registered except its redirect URI, read through the URL parser, which writes it in ASCII. Never add `client_name` or another registered string to the page. An `http` or `https` redirect shows its whole host, a lookalike as punycode, with the last two labels in bold. Only a loopback address over `http` or `https` reads as an app on this device. A redirect with any other scheme shows as the whole URI in one block with no emphasis, because the device picks the app that opens it and the page cannot tell which part names the destination.
- `src/auth/confirm.ts` and `src/auth/verify.ts` carry the pending authorization in the signed `lily_mcp_pending` cookie, not in the emailed link, so a magic link completes only in the browser that asked for it. The cookie lives 10 minutes, as long as the API's magic link.
- `src/widgets/` holds the HTML templates ChatGPT renders for widget tools. `src/widgets/resources.ts` serves them as `ui://widget/...` resources, and `widgetMeta()` in `src/widgets/constants.ts` links a tool to one.
- `src/__tests__/` holds every test. `createMockApiClient()` in `src/__tests__/mocks/api-client.ts` stubs the API, so tests stay off the network.

## Rules

- **Import with `@lily/mcp/*`**, as in `import { ApiClient } from '@lily/mcp/api-client'`, including between files of one folder. `tsconfig.json` maps the package name to `src`, and vitest resolves it with `vite-tsconfig-paths`.
- **Public routes start with `API_PREFIX`.** Build every user route as `` `${baseUrl}${API_PREFIX}/plants` ``, with `API_PREFIX` from `@lily/shared`. `/internal/magic-link` and `/internal/service-token` stay unprefixed, because the API mounts its internal group outside `/api/v1`. `API_BASE_URL` is the bare API origin.
- **Show users `publicApiFailure()` text.** The message of an API `ExternalServiceError` holds the internal API URL. `errorResult` in `src/tools/handlers.ts` replaces it with `publicApiFailure()` and the full error goes to the logs. Let new API failures reach the user through that path.
- **A tool fails as a result.** `src/tools/handlers.ts` turns every failure into a `CallToolResult` with `isError: true`, so the model reads it. A JSON-RPC error makes the client mark the tool unavailable.
- **Tool input schemas are closed.** `inputJsonSchema` emits `additionalProperties: false` so a model does not invent arguments, while decoding stays lenient.
- **Escape every user-written string.** A plant or room name reaches the model and the widget. Pass it through `escapeInlineMarkdown()` from `src/tools/markdown.ts` in text output, and through the widgets' `esc()` from `src/widgets/templates/styles.ts` in HTML. The OAuth pages use `escapeHtml()` from `src/auth/html.ts`.
- **Widget buttons send a follow-up message.** A button calls `window.openai.sendFollowUpMessage` with a prompt, and the model then calls the tool, because `callTool` crashes ChatGPT.
- **A widget tool carries `_meta` twice.** ChatGPT binds `structuredContent` to the widget only when `_meta` is on the tool in `tools/list` and on the `tools/call` result. For any tool annotated with `Tool.Meta`, `toMcpTool` in `src/tools/handlers.ts` adds it to the tool in `tools/list` and `successResult` adds it to the `tools/call` result.
- **Sessions live in memory.** `McpServer.layerHttp` keeps each `Mcp-Session-Id` in the process. After a restart the server answers an old session id with 404 and the client initializes again. Run one instance, or route each session to the same one.
- **CORS fails closed.** `MCP_ALLOWED_ORIGINS` is an allowlist, and an empty one denies every browser origin. A client outside a browser authenticates with its bearer and needs no origin.
