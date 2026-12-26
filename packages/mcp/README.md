# @lily/mcp

A Model Context Protocol server that lets AI assistants such as ChatGPT work with a user's Lily account over OAuth 2.1.

An assistant connected to it can list and add plants, read a plant's details and care history, record a care, fetch the care schedule and ask the knowledge base a question. ChatGPT renders plant cards and task lists as HTML widgets. The server runs on Bun with `effect/ai` `McpServer` at `/mcp`, on port 3001 by default.

## How it fits

```
ChatGPT or another MCP client
        │  OAuth 2.1 bearer
        ▼
  CORS, security headers, endpoint guard
        │
   McpServer (/mcp)
   ├── tools       ─▶ src/api-client.ts ─▶ @lily/api  /api/v1/*
   ├── resources   ─▶ src/api-client.ts ─▶ @lily/api  /api/v1/*
   └── widgets     ─▶ HTML templates for ChatGPT

OAuth routes ─▶ @lily/api  /internal/*  (magic link, service token)
OAuth state  ─▶ @lily/db   OAuth tables, rate_limits
```

The server is a client of [`@lily/api`](../api/README.md). It calls the public routes under `/api/v1` with the user's API token, and the unprefixed `/internal` routes with the service secret during login. It connects to the main database through [`@lily/db`](../db/README.md) and uses only its own OAuth tables, plus the API's `rate_limits` table to limit client registrations per IP. [`@lily/shared`](../shared/README.md) gives it `API_PREFIX` and the API response types.

## Tools

| Tool | Description |
| --- | --- |
| `list_plants` | The user's living plants, the plants they look after for someone else and their canopy's plants. A filter narrows it to the plants that need attention or are overdue, or lists the dead plants instead. Widget. |
| `get_plant_details` | A plant's details and its recent care logs. Widget. |
| `care_plant` | Records a watering, fertilization, misting or repotting. Widget. |
| `create_plant` | Adds a plant with a watering schedule, to the user's canopy when `canopy` is true. An optional `species`, which the model reads from a photo the user shares, takes the care of a catalog entry only when it is exactly that entry's scientific name or one of its common names in any language, ignoring case, accents and punctuation. A scientific name followed by a quoted cultivar counts as that scientific name, and "Common (Scientific)" counts when both name the same entry. The result names the name that matched. A species that is not exact but has close entries adds nothing: the result lists up to five of them, each with the species to send, and the model asks the user, then calls again with that species or without `species`. A species with no close entry, or a catalog the tool cannot read, adds the plant with the model's values. The result says why, gives the plant's ID for `update_plant`, and says that another `create_plant` would add a second plant. When no entry matched, the result also says that pet safety was not checked against the catalog. Without `species` the tool adds the plant by its name and does not read the catalog. The tool takes no image. Text only. |
| `update_plant` | Changes a plant's name, room and care intervals. A `null` fertilization, misting or repotting interval stops that care. Text only. |
| `create_room` | Creates a room, in the user's canopy when `canopy` is true. Text only. |
| `mark_plant_dead` | Marks a plant as dead with a cause and a note. Destructive. Text only. |
| `undo_care_log` | Deletes a care log by the ID that `get_care_history` prints. Destructive. Text only. |
| `delete_plant` | Deletes a plant, its photos and its history. Destructive, and its description tells the model to confirm and to offer `mark_plant_dead`. Text only. |
| `get_care_tasks` | Pending tasks grouped as overdue, today and upcoming. Widget. |
| `get_overdue_plants` | Only the overdue plants. Widget. |
| `ask_plant_question` | A question to the knowledge base. Text only. |
| `list_rooms` | The user's rooms and their canopy's rooms, with the number of plants in each. Text only. |
| `get_care_history` | The logged care, newest first, of one plant, or the recent care on the user's plants and their Canopy's plants. Text only. |
| `search_plant_catalog` | The catalog species that match a name, with their care needs. Text only. |
| `get_vacation` | The user's vacation and its first and last day. Text only. |
| `get_account` | The user's profile, reminder settings, plan and plant limit. Text only. |
| `set_vacation` | Sets the user's vacation from its first and last day, or cancels it. Text only. |
| `update_reminders` | Changes the reminder time, the care reminders switch and the quiet hours. Text only. |
| `identify_plant` | Identifies the plant in a photo the user attached in ChatGPT, which ChatGPT passes as a file through `_meta["openai/fileParams"]`. Only a client with the `fileLinks` client feature sees it, and today that is only ChatGPT. Other clients identify the plant from the photo themselves and pass its species to `create_plant`. The server downloads the file only from a host in `MCP_FILE_HOST_ALLOWLIST`, then posts it to the API's plant identification, which spends one of the user's monthly identifications. The result lists up to five species, most likely first, each as the name to pass to `create_plant`. When the download or the API fails, the text says that no identification was used and that the model can identify the plant itself. When the API answers but the server cannot read the answer, the text says the identification may have counted. Text only. |
| `set_plant_photo` | Makes a photo the user attached in ChatGPT the photo of one of their plants, the one the app shows on the plant's card. It replaces the current photo and leaves the plant's other photos alone. Like `identify_plant`, it needs the `fileLinks` client feature and downloads the file only from a host in `MCP_FILE_HOST_ALLOWLIST`, then sends it to the API's `PUT /plants/:id/image`. It uses no identification. The model calls it after `create_plant` with the new plant's ID and the same file, or on a plant the user already has. Text only. |

`tools/list` shows a tool only to a client that has every client feature the tool needs. `src/client-features.ts` reads the features from what the client sent at `initialize`, and a client it does not recognize gets none. Every tool but `identify_plant` and `set_plant_photo` needs no feature, so every client sees it. A client without `identify_plant` reads in the server instructions (`src/instructions.ts`) to identify a photo itself and pass its guess as `species` to `create_plant`. A client without `set_plant_photo` cannot send Lily a photo, so a plant it adds has no photo until the user sets one in the app.

The server also exposes two resources, `plant://{plantId}` and `care-schedule://today`.

## Signing in

1. The client finds the server's metadata under `/.well-known/` and registers itself at `/oauth/register`.
2. `/oauth/authorize` checks the request against the registered client and sends the user to a consent page. The page says where the authorization goes. It shows the host of a website, an app on this device for a loopback address, or the whole link for any other scheme. It does not show the client's name, which anyone can register. The user enters their email, and the server asks the API to email a magic link.
3. The link opens `/verify` in the same browser. The server trades the link's code for an API token, stores it, and redirects to the client with an authorization code.
4. The client exchanges the code at `/oauth/token` with PKCE (S256 only).

Each connection holds the scopes it asked for, among the seven of `SCOPES_SUPPORTED` in `@lily/shared/auth`: `plants:read`, `plants:write`, `plants:delete`, `photos:write`, `knowledge:read`, `account:read` and `account:write`. A connection that asks for none gets all seven. Only `identify_plant` and `set_plant_photo` need `photos:write`.

## Protocol behavior

- `initialize` returns an `Mcp-Session-Id` that later requests must send. Sessions live in the process memory, so after a restart the server answers an old id with 404 and the client initializes again.
- The server rejects JSON-RPC batches with 400, an `Accept` header without `application/json` or `text/event-stream` with 406, and an `Origin` outside `MCP_ALLOWED_ORIGINS` with 403.
- `GET /mcp` with a bearer answers 200, because ChatGPT probes it before calling a tool.
- An error outside `/oauth/*` and the browser sign-in pages has an RFC 9457 problem body (`application/problem+json`), a missing route included. The OAuth routes answer RFC 6749 errors, and a JSON-RPC error stays JSON-RPC.
- CORS fails closed. With `MCP_ALLOWED_ORIGINS` empty, the server denies every cross-origin browser request. Clients outside a browser use their bearer and are unaffected.
- A call to a tool that `tools/list` did not show the session answers the JSON-RPC error `Tool '<name>' not found`, once the token holds the tool's scope. A token without that scope gets the scope challenge first, because the endpoint guard runs before the transport. Either way the tool does not run.
- `identify_plant` and `set_plant_photo` downloads fail closed. With `MCP_FILE_HOST_ALLOWLIST` empty, the default, they refuse every file before any request.

## Commands

Run these from the repository root.

```bash
bun run --filter=@lily/mcp dev      # watch mode on port 3001
bun run --filter=@lily/mcp start    # the same server without watch mode
bun run --filter=@lily/mcp test     # vitest
bunx turbo run tsc --filter=@lily/mcp
bun run --filter=@lily/mcp lint     # lint:fix to apply fixes

docker build -f Dockerfile.mcp -t lily-mcp .
```

## Environment

```bash
MCP_PORT=3001
MCP_SERVER_URL=http://localhost:3001   # public origin, no path; used in the OAuth metadata
MCP_ALLOWED_ORIGINS=                   # comma-separated allowlist, empty denies every origin
API_BASE_URL=http://localhost:3000     # API origin, without /api/v1
SERVICE_TOKEN_SECRET=                  # same value as the API's
DATABASE_URL=                          # the main database, for the OAuth and rate limit tables
```

See [`.env.example`](../../.env.example).

## Related documentation

- [`CLAUDE.md`](CLAUDE.md) has the conventions for this package.
- [`CONTEXT.md`](CONTEXT.md) defines its terms.
- [Root README](../../README.md) covers the monorepo.
- [Model Context Protocol](https://modelcontextprotocol.io).
