# auth.md

You are an agent. This page tells you how to get an access token for Lily's MCP server, so you can read and change a user's plants on their behalf. Lily has no public REST API. The MCP server at `https://mcp.withlily.app/mcp` is its only programmatic interface, and it accepts only OAuth 2.1 access tokens that a signed-in user granted.

The flow is: discover, identify your client, send the user to sign in, exchange the code for tokens, call the MCP server, refresh, revoke. Follow the steps in order.

## Step 1. Discover

Send an MCP request without a token. The server answers 401 and names its protected resource metadata:

```http
POST https://mcp.withlily.app/mcp
```

```http
HTTP/1.1 401 Unauthorized
WWW-Authenticate: Bearer resource_metadata="https://mcp.withlily.app/.well-known/oauth-protected-resource"
```

### 1a. Fetch the protected resource metadata (RFC 9728)

Fetch the URL from the header. The same document is also at `https://mcp.withlily.app/.well-known/oauth-protected-resource/mcp`, the path RFC 9728 derives from the resource.

```http
GET https://mcp.withlily.app/.well-known/oauth-protected-resource
```

```json
{
  "resource": "https://mcp.withlily.app/mcp",
  "authorization_servers": ["https://mcp.withlily.app"],
  "scopes_supported": ["plants:read", "plants:write", "plants:delete", "photos:write", "knowledge:read", "account:read", "account:write"],
  "bearer_methods_supported": ["header"],
  "resource_name": "Lily Plant Care"
}
```

- `resource`: the MCP endpoint your token is for.
- `authorization_servers`: the issuer that grants tokens. Fetch its metadata next.
- `scopes_supported`: what a token can be granted. See Step 6.
- `bearer_methods_supported`: send the token in the `Authorization` header only.

### 1b. Fetch the authorization server metadata (RFC 8414)

```http
GET https://mcp.withlily.app/.well-known/oauth-authorization-server
```

```json
{
  "issuer": "https://mcp.withlily.app",
  "authorization_endpoint": "https://mcp.withlily.app/oauth/authorize",
  "token_endpoint": "https://mcp.withlily.app/oauth/token",
  "registration_endpoint": "https://mcp.withlily.app/oauth/register",
  "revocation_endpoint": "https://mcp.withlily.app/oauth/revoke",
  "scopes_supported": ["plants:read", "plants:write", "plants:delete", "photos:write", "knowledge:read", "account:read", "account:write"],
  "response_types_supported": ["code"],
  "grant_types_supported": ["authorization_code", "refresh_token"],
  "token_endpoint_auth_methods_supported": ["none"],
  "code_challenge_methods_supported": ["S256"],
  "client_id_metadata_document_supported": true,
  "authorization_response_iss_parameter_supported": true
}
```

Your client is public: there is no client secret. PKCE with `S256` is required.

## Step 2. Pick a method

Lily supports one method: the OAuth 2.1 authorization code flow with PKCE (S256), delegated by a user.

A human must sign in once, in a browser, with their email. An email with no Lily account gets an account at that sign-in. Lily does not support agent-only registration: there is no anonymous registration, no identity assertion (ID-JAG) exchange, no email-only service registration and no claim code. If no user can open a browser, stop here.

## Step 3. Identify your client

Use one of two ways. A client metadata document needs no call to Lily. Registration gives you a `client_id` to keep.

### 3a. Publish a client metadata document

Host a JSON document at an `https` URL with a path, and use that URL as your `client_id` ([draft-ietf-oauth-client-id-metadata-document](https://datatracker.ietf.org/doc/draft-ietf-oauth-client-id-metadata-document/)):

```http
GET https://agent.example/oauth/client.json
```

```json
{
  "client_id": "https://agent.example/oauth/client.json",
  "client_name": "Example Agent",
  "redirect_uris": ["https://agent.example/oauth/callback"],
  "grant_types": ["authorization_code", "refresh_token"],
  "response_types": ["code"],
  "token_endpoint_auth_method": "none"
}
```

- `client_id` must equal the document's URL character for character. Lily does not normalize it, so write it with a lower-case host, without the default port and without `.` or `..` segments. The URL has no user name, password or fragment, and at most 2048 characters.
- `redirect_uris` is required and follows the rules of registration below. The redirect URI you send later must equal one of these exactly.
- `grant_types` and `response_types` are optional. When present they must include `authorization_code` and `code`. Lily authenticates every client at the token endpoint with `none`, so the client must be able to use it. When the document has `token_endpoint_auth_methods_supported`, that list must include `none`. Otherwise `token_endpoint_auth_method` must be absent or `none`. A client that names another method, such as `private_key_jwt`, and lists `none` beside it is accepted. Lily ignores a `client_assertion` at the token endpoint and checks the code with PKCE. A `client_secret` is refused.
- Lily fetches the document when the user opens the authorization URL. The URL must answer `200` within 5 seconds, without a redirect, with at most 64 KB of JSON. Its host must resolve only to public addresses. When any of these fails, the error says only that the document could not be fetched.
- Each address may start 30 document fetches per hour. Every request that misses Lily's cache counts, before the fetch: a fetch that fails counts, and so does a request refused with 429. A document served from Lily's cache does not count. See [Rate limits](#rate-limits).
- Lily keeps a valid document for its `Cache-Control` `max-age`, at most 24 hours, and 5 minutes when the response gives none. `no-store` and `no-cache` make Lily fetch it at each of the three steps of every sign-in (authorize, consent, email), and each of those fetches counts against the limit above.

### 3b. Register with dynamic client registration

Register once with dynamic client registration (RFC 7591), then keep the `client_id`.

```http
POST https://mcp.withlily.app/oauth/register
Content-Type: application/json

{
  "redirect_uris": ["http://127.0.0.1:8976/callback"],
  "client_name": "Example Agent",
  "grant_types": ["authorization_code", "refresh_token"],
  "response_types": ["code"],
  "token_endpoint_auth_method": "none"
}
```

```http
HTTP/1.1 201 Created
Content-Type: application/json

{
  "redirect_uris": ["http://127.0.0.1:8976/callback"],
  "client_name": "Example Agent",
  "grant_types": ["authorization_code", "refresh_token"],
  "response_types": ["code"],
  "token_endpoint_auth_method": "none",
  "client_id": "0b8f5d6e-3c1a-4f7e-9d2b-6a5c4e3f2a1b",
  "client_id_issued_at": 1796428800
}
```

- `redirect_uris` is the only required field. Each entry must be an absolute URI. `javascript:`, `data:` and `vbscript:` URIs are refused. A loopback `http` address or a custom scheme such as `myagent://callback` is accepted.
- The redirect URI you send later must equal one of these exactly.
- The server allows 300 registrations per client IP address per hour. The 301st answers 429 with `Retry-After`, the seconds left in the hour. Register once and reuse the `client_id`.

## Step 4. Send the user to sign in

1. Generate a random `code_verifier` of 43 to 128 characters (RFC 7636).
2. Compute `code_challenge` = BASE64URL(SHA-256(`code_verifier`)), without padding.
3. Generate a random `state`.
4. Open this URL in the user's browser:

```
https://mcp.withlily.app/oauth/authorize?response_type=code
  &client_id=<client_id>
  &redirect_uri=http%3A%2F%2F127.0.0.1%3A8976%2Fcallback
  &code_challenge=<code_challenge>
  &code_challenge_method=S256
  &scope=plants%3Aread%20plants%3Awrite%20knowledge%3Aread
  &state=<state>
  &resource=https%3A%2F%2Fmcp.withlily.app%2Fmcp
```

- `response_type` is required and must be `code`. Any other value answers 400 `unsupported_response_type`.
- `scope` is a space-separated subset of `scopes_supported`. Leave it out to request all seven. An unknown scope fails the whole request.
- `code_challenge_method` defaults to `S256`. Any other value is refused.
- `resource` is optional. Send the MCP endpoint, `https://mcp.withlily.app/mcp`. Lily also accepts it with a trailing slash and the bare `https://mcp.withlily.app`, and stores the MCP endpoint for all three. Any other value answers 400 `invalid_target`, also when it is the second `resource` of the request.
- Send every other parameter once. A parameter sent twice answers 400 `invalid_request`.

The server checks the request, then redirects to its consent page. The page shows the user where the authorization will go (the host of your redirect URI), lists each scope the authorization grants with what it allows, and asks for the user's email. It does not show your `client_name`. Tell the user what the page will ask for. The page and its error pages are in English, or in French when the browser's highest-weighted `Accept-Language` preference is French (primary subtag `fr`).

Lily emails the user a magic link, in the language of the page. An email with no Lily account gets a link too, and opening it creates the account, with the time zone and language of the browser. The user must open the link in the same browser, within 10 minutes. Lily then redirects to your redirect URI:

```
http://127.0.0.1:8976/callback?code=<authorization_code>&state=<state>&iss=https%3A%2F%2Fmcp.withlily.app
```

Check that `state` equals the value you sent, and that `iss` equals the `issuer` of the authorization server metadata (RFC 9207). If the link expires or opens in another browser, the user sees an error page and you start Step 4 again.

## Step 5. Exchange the code for tokens

The authorization code is single use and expires 10 minutes after the user signs in.

```http
POST https://mcp.withlily.app/oauth/token
Content-Type: application/x-www-form-urlencoded

grant_type=authorization_code&code=<authorization_code>&client_id=<client_id>&code_verifier=<code_verifier>
```

```json
{
  "access_token": "<opaque token>",
  "token_type": "Bearer",
  "expires_in": 3600,
  "scope": "plants:read plants:write knowledge:read",
  "refresh_token": "<opaque token>"
}
```

The access token lasts one hour. The refresh token lasts 365 days and works once.

### Refresh

Before the access token expires, or after a call fails with `invalid_token`, refresh:

```http
POST https://mcp.withlily.app/oauth/token
Content-Type: application/x-www-form-urlencoded

grant_type=refresh_token&refresh_token=<refresh_token>&client_id=<client_id>
```

The response has the same shape, with a new `access_token` and a new `refresh_token`. The old refresh token stops working at once, so store the new one before you do anything else. The scopes stay those the user granted.

## Step 6. Use the access token

Send the token as a bearer on every MCP request (Streamable HTTP transport). The server accepts MCP protocol versions `2025-06-18`, `2025-03-26` and `2024-11-05`.

```http
POST https://mcp.withlily.app/mcp
Authorization: Bearer <access_token>
Content-Type: application/json
Accept: application/json, text/event-stream

{"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "example-agent", "version": "1.0.0"}}}
```

Send the `Mcp-Session-Id` from the response on every later request. If the server answers 404 to a session id, initialize again.

What each scope allows:

| Scope | Tools |
|---|---|
| `plants:read` | `list_plants`, `get_plant_details`, `get_care_tasks`, `get_overdue_plants`, `list_rooms`, `get_care_history`, `search_plant_catalog` |
| `plants:write` | `care_plant`, `create_plant`, `update_plant`, `create_room` |
| `plants:delete` | `mark_plant_dead`, `undo_care_log`, `delete_plant` |
| `photos:write` | `identify_plant`, `set_plant_photo` |
| `knowledge:read` | `ask_plant_question` |
| `account:read` | `get_vacation`, `get_account` |
| `account:write` | `set_vacation`, `update_reminders` |

The server checks the token and its scopes before a tool runs, and answers a failed check over HTTP.

Every request needs a valid token, `initialize` and `tools/list` included. If the token is unknown, expired or revoked, or the user's Lily session ended, the server answers 401:

```http
HTTP/1.1 401 Unauthorized
WWW-Authenticate: Bearer error="invalid_token", error_description="The access token expired.", resource_metadata="https://mcp.withlily.app/.well-known/oauth-protected-resource"
```

Refresh once (Step 5). If the next call still answers 401, start again at Step 4.

### Step-up: ask for more scopes

`tools/list` returns every tool, whatever your scopes. Each tool names its scope in `_meta.securitySchemes`. If you call a tool or read a resource that your token's scopes do not cover, the server answers 403 and the tool does not run:

```http
HTTP/1.1 403 Forbidden
WWW-Authenticate: Bearer error="insufficient_scope", error_description="The care_plant tool needs the plants:write scope, which this connection was not granted.", scope="plants:read plants:write", resource_metadata="https://mcp.withlily.app/.well-known/oauth-protected-resource"
```

`scope` lists every scope the connection needs: the ones it holds and the missing one. Start again at Step 4 with exactly that `scope`, then send the same call with the new token. The same 403 answers a token that holds the scope when a later sign-in of the same `client_id` granted fewer scopes, because the server keeps one Lily session per user and client. Its `error_description` then says that the Lily session does not carry the scope. In a JSON-RPC batch, one call refused with a 401 or 403 refuses the whole batch, and no call in it runs.

A client whose registered redirect URI is on `chatgpt.com` gets the same challenge for a tool inside a 200 result instead, because that is the form ChatGPT acts on:

```json
{
  "isError": true,
  "content": [{"type": "text", "text": "The care_plant tool needs the plants:write scope, which this connection was not granted. Reconnect Lily to grant it."}],
  "_meta": {"mcp/www_authenticate": ["Bearer error=\"insufficient_scope\", error_description=\"...\", scope=\"plants:read plants:write\", resource_metadata=\"https://mcp.withlily.app/.well-known/oauth-protected-resource\""]}
}
```

## Errors

Errors from `/oauth/register`, `/oauth/authorize`, `/oauth/token` and `/oauth/revoke` are OAuth 2.0 errors (RFC 6749): `{"error": "<code>", "error_description": "<text>"}`.

Every other error that an agent receives from `https://mcp.withlily.app` is a problem details object (RFC 9457) with `Content-Type: application/problem+json`. That includes the 401 and 403 of `/mcp` and the 404 of a path that does not exist. The sign-in pages that the user's browser opens, `/consent`, `/confirm` and `/verify`, are not for agents and answer in their own format. `code` names the problem and `hint` says what to do next:

```json
{
  "type": "about:blank",
  "title": "Unauthorized",
  "status": 401,
  "detail": "This endpoint needs an OAuth 2.1 access token in the Authorization header.",
  "code": "unauthorized",
  "hint": "Read https://mcp.withlily.app/.well-known/oauth-protected-resource, then get a token as https://withlily.app/auth.md describes."
}
```

A JSON-RPC error from `/mcp` keeps the JSON-RPC shape.

| Code | Where | What to do |
|---|---|---|
| `invalid_request` (400) | `/oauth/register` | The body is not JSON, or not valid. Send `Content-Type: application/json` and an object whose `redirect_uris` is a nonempty array of absolute, non-script URIs. |
| `invalid_request` (429) | `/oauth/register` | Too many registrations from your IP address. Wait for `Retry-After` seconds and reuse a `client_id` you already have. |
| `too_many_requests` (429) | discovery routes | Too many requests from your IP address. Wait for `Retry-After` seconds. See [Rate limits](#rate-limits). |
| `invalid_request` | `/oauth/authorize` | `client_id`, `redirect_uri`, `response_type` or `code_challenge` is missing, a parameter other than `resource` is sent twice, the redirect URI is not registered, or the method is not `S256`. Fix the URL. |
| `invalid_client` | `/oauth/authorize` | The `client_id` is unknown, or Lily refused its client metadata document. `error_description` says why: the URL is not a valid document URL, the document could not be fetched, is larger than 64 KB, is not valid client metadata, or names another `client_id`. "Could not be fetched" covers a host that resolves to a non-public address, a failed connection, an answer other than 200 and a timeout. Fix the document, or register (Step 3). |
| `temporarily_unavailable` (429) | `/oauth/authorize`, `/consent`, `/confirm` | Your address started too many client metadata document fetches this hour. `/consent` answers with an error page and `/confirm` with a JSON `error` for the user, not this code. Wait for `Retry-After` seconds. |
| `invalid_scope` | `/oauth/authorize` | A requested scope is not in `scopes_supported`. |
| `invalid_target` | `/oauth/authorize` | `resource` names another server. Send `https://mcp.withlily.app/mcp`, or leave `resource` out. |
| `unsupported_response_type` | `/oauth/authorize` | `response_type` is not `code`. Lily issues authorization codes only. |
| `invalid_request` | `/oauth/token` | A required form field is missing or sent twice, or the server could not read the body. |
| `invalid_grant` | `/oauth/token` | The code or refresh token is unknown, used, expired, or issued to another `client_id`, or PKCE failed. Start again at Step 4. |
| `unsupported_grant_type` | `/oauth/token` | Use `authorization_code` or `refresh_token`. |
| `invalid_request` | `/oauth/revoke` | The `token` field is missing or sent twice, or the server could not read the body. |
| `server_error` (500) | any | Retry later with backoff. |
| `unauthorized` (401) | `/mcp` | No bearer token. Do Steps 3 to 5. |
| `invalid_token` (401) | `/mcp` | The access token is unknown, expired or revoked, or the user's Lily session ended. `error_description` in `WWW-Authenticate` names the cause. Refresh once. If the next call still answers 401, start again at Step 4. |
| `insufficient_scope` (403) | `/mcp` | The token lacks the scope a `tools/call` or `resources/read` needs. Start again at Step 4 with the `scope` of `WWW-Authenticate`, then send the call again. |
| `forbidden` (403) | `/mcp` | The request carries an `Origin` header the server does not allow. It has no `WWW-Authenticate`. |
| `session_not_found` (404) | `/mcp` | The `Mcp-Session-Id` is unknown, for example after a server restart. Send `initialize` again without that header. |
| `not_found` (404) | any other path | No route matches the method and path. https://mcp.withlily.app/openapi.json lists every route. |
| `insufficient_scope` | `tools/call` result, `chatgpt.com` clients only | The token lacks the scope the tool needs. `_meta["mcp/www_authenticate"]` holds the challenge. Start again at Step 4 with its `scope`. |

Do not retry a 4xx with the same request, except a 429 after `Retry-After`. Retry a 5xx with exponential backoff.

## Rate limits

Three quotas apply to each client IP address, in fixed windows:

| Policy | Quota | Routes |
|---|---|---|
| `discovery` | 120 requests per 60 seconds, shared by the routes | `GET` or `HEAD` of `/openapi.json`, `/mcp/server-card`, `/.well-known/oauth-protected-resource`, `/.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-authorization-server`, `/.well-known/mcp.json` |
| `oauth-register` | 300 requests per 3600 seconds | `POST /oauth/register` |
| `client-metadata-fetch` | 30 document fetches per 3600 seconds | `GET /oauth/authorize`, and the sign-in pages that follow it, when the `client_id` is a document URL that Lily has not cached |

The responses of the first two, except a 304 or a 5xx, carry the `RateLimit-Policy` and `RateLimit` fields of the IETF draft [RateLimit header fields for HTTP](https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/) (draft 12, not yet an RFC). `q` is the quota, `a` is what is left of it, and `w` is in seconds:

```http
RateLimit-Policy: "discovery";q=120;w=60
RateLimit: "discovery";a=117;w=42
```

The server counts at most 10,000 addresses for `discovery` in one window. A new address past that is not counted, and its responses carry no `RateLimit` fields.

`client-metadata-fetch` counts every request that misses the cache, before the fetch, including fetches that fail and requests it refuses. A client whose document Lily has cached is never refused. Only its 429 carries the fields.

Over the quota, the server answers 429 with `Retry-After`, the seconds until the window ends. The discovery routes answer with a problem whose `code` is `too_many_requests`. `/oauth/register` answers with the OAuth error `invalid_request`, and `/oauth/authorize` with `temporarily_unavailable`. Past `client-metadata-fetch`, `/consent` answers with an error page and `/confirm` with a JSON `error` for the user.

The email step of the consent page also counts magic links: 3 per minute and 20 per hour for each email, and 30 per hour for each browser address, shared with the sign-in of the Lily app. Past them, `/confirm` answers 429 with `Retry-After`, and the page tells the user how many minutes to wait. When the wait is unknown, it answers 429 without `Retry-After`, and the page tells the user to try again later.

## Versions and deprecation

The MCP protocol version is agreed at `initialize`, and you send it back in the `MCP-Protocol-Version` header on every later request (Step 6).

Lily removes a tool, a scope or an endpoint only after at least 30 days of notice. During that time, the responses it affects carry:

- `Deprecation` (RFC 9745): the date it was deprecated, such as `Deprecation: @1798761600`.
- `Sunset` (RFC 8594): the date it goes away, such as `Sunset: Sat, 06 Feb 2027 00:00:00 GMT`.
- `Link` with `rel="deprecation"` (RFC 9745) to the policy: `Link: <https://withlily.app/en/mcp>; rel="deprecation"; type="text/html"`.

Nothing is deprecated today, so no response carries these headers.

## Revocation

Revoke a token when the user disconnects (RFC 7009):

```http
POST https://mcp.withlily.app/oauth/revoke
Content-Type: application/x-www-form-urlencoded

token=<refresh_token>&token_type_hint=refresh_token
```

The server answers 200 with an empty body, also for a token it does not know. `token_type_hint` is optional. The server revokes the token as either kind, whatever the hint says. Revoking a refresh token ends its connection: every access and refresh token of that user and client stops working. That holds for a refresh token that a refresh already replaced, until it would have expired. Revoking only the access token leaves the refresh token valid.

More about the server and its tools: https://withlily.app/en/mcp
