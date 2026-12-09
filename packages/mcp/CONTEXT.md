# MCP domain language

The vocabulary of the MCP server. It names what an AI client sees through the protocol and how a connection signs in to a Lily account.

## Protocol

| Term | Meaning | Avoid |
| --- | --- | --- |
| **Tool** | A function the AI client can call, declared with `Tool.make` in `src/tools/definitions.ts`. Each one needs one scope. | |
| **File parameter** | A tool parameter that ChatGPT fills with a file the user attached in the chat, an object with its `download_url` and `file_id`. `identify_plant` and `set_plant_photo` each take one, `image`. | Attachment |
| **Client feature** | Something an AI client can do beyond the protocol, read from what it sent at `initialize` by `FEATURE_DETECTORS` in `src/client-features.ts`. The only one is `fileLinks`: the client turns a file the user attached into an https `download_url` that it passes in a file parameter. A tool that needs a feature is listed only to a client that has it. | Host, provider |
| **Auth feature** | Something an OAuth client does beyond the authorization spec, read from its client ID and registered redirect URIs by `AUTH_FEATURE_DETECTORS` in `src/client-features.ts`. The endpoint guard reads it from the access token, before any message is dispatched. The only one is `resultChallenges`: the client starts a new authorization from a scope challenge in a tool result. | Client kind |
| **Widget tool** | A tool whose result ChatGPT renders as an HTML widget, linked by `widgetMeta()` to a `ui://widget/...` template. The other tools, such as `create_plant` and `ask_plant_question`, are text-only tools, which return text alone. | |
| **Resource** | Read-only data the client fetches by URI, `plant://{plantId}` or `care-schedule://today`. Both need the `plants:read` scope. | |
| **Session** | The `Mcp-Session-Id` that `initialize` returns and every later request sends. It lives in the process memory. | |

## Connection

| Term | Meaning | Avoid |
| --- | --- | --- |
| **OAuth client** | An AI client that signs in for a user. It either registered through `/oauth/register`, which limits registrations per client IP, or uses the URL of its client metadata document as its `client_id`. | |
| **Client metadata document** | The JSON that a client publishes at the https URL it uses as `client_id`, listing its redirect URIs. The server fetches it on authorization and caches it for at most 24 hours. | CIMD in prose |
| **Scope** | One of the seven in `SCOPES_SUPPORTED` from `@lily/shared/auth` (`packages/shared/src/domains/auth/scopes.ts`): `plants:read`, `plants:write`, `plants:delete`, `photos:write`, `knowledge:read`, `account:read` or `account:write`. A connection gets the scopes it asked for, or all seven when it asked for none. `grantScopes` in `src/auth/scopes.ts` decides. | |
| **Access token** | The OAuth bearer an AI client sends to this server. It lasts 1 hour and its refresh token 365 days. The API never sees it. | |
| **Connection** | The signed-in AI client behind one request: its user, its scopes and its client kind. The endpoint guard resolves it from the access token. | Session |
| **Challenge** | The answer to a request the connection may not make: a 401 that asks for a sign-in, or a 403 that asks for more scopes. ChatGPT gets the scope challenge inside the tool result. | Auth error |
| **Step-up** | A new authorization that a client runs after a scope challenge, with the scopes the challenge lists. | |
| **API credentials** | The API JWT and API refresh token of one connection, stored per user and OAuth client in `oauth_connection_api_credentials`. The API JWT carries the scopes the connection was granted, so the API refuses what the connection may not do. The server sends it to the API on the user's behalf and refreshes it when it expires. The code exchange of a new authorization of the client, such as a step-up, replaces it, in the same transaction as the new tokens. Until then the authorization code keeps the session, so an authorization the client never redeems changes nothing. A connection without its own API credentials signs in again. The older `oauth_user_api_credentials`, one app session per user, is no longer read or written. | |
| **Pending authorization** | An OAuth request that waits for the user to open the magic link. It travels in the signed `lily_mcp_pending` cookie for 10 minutes, with the browser's zone and language, which the API gives to an account that the link creates. | |
| **Service secret** | `SERVICE_TOKEN_SECRET`, which the server shares with the API and sends as `X-Service-Secret` on the API's internal routes. It also signs the `lily_mcp_pending` cookie, so changing it voids every pending authorization. | |

## Plants

| Term | Meaning | Avoid |
| --- | --- | --- |
| **Ownership label** | The text a tool or widget adds to a plant the user does not own, from `ownershipLabel()`. It names the owner the user is caretaking for, or the canopy that owns the plant. An owned plant has none. | |
| **Memorial label** | "In memory", which a widget shows in place of the health of a [dead plant](../api/CONTEXT.md#plant-and-ownership). | |

## Relationships

- Plant, Dead plant, Needs attention, Care, Care schedule, Canopy and Caretaker are API concepts. [`packages/api/CONTEXT.md`](../api/CONTEXT.md) owns them, under [Care](../api/CONTEXT.md#care), [Canopy](../api/CONTEXT.md#canopy) and [Absence](../api/CONTEXT.md#absence).
- The OAuth tables are in `packages/db/src/schema/oauth.ts`, and `rate_limits` is in `packages/db/src/schema/auth.ts`. [`packages/db/CONTEXT.md`](../db/CONTEXT.md) owns the stored terms.
- `API_PREFIX` and `ExternalServiceError` come from `@lily/shared`. [`packages/shared/CONTEXT.md`](../shared/CONTEXT.md) owns its entry points.
