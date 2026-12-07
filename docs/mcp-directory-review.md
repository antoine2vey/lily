# MCP directory review

A directory that lists MCP servers sends a reviewer who connects an assistant to `https://mcp.withlily.app/mcp` and signs in. The reviewer has no access to a Lily mailbox, so the sign-in must finish without the magic link email. This sheet is the procedure for every directory and every OAuth client, whether the client registers itself or names a client ID metadata document. Nothing in the server depends on which directory sends the reviewer.

## How the reviewer signs in

An address on the API's `REVIEWER_EMAILS` list signs in without an email. The same list lets an app store reviewer into the app.

1. The assistant opens the Lily consent page. The page shows where the authorization goes and lists the scopes the assistant asked for.
2. The reviewer enters the reviewer address and selects **Send magic link**.
3. The API makes the sign-in code but sends no email. It gives the code to the MCP server, which trades it for the reviewer's session at once.
4. The page sends the browser back to the assistant, as the emailed link would. The assistant exchanges the authorization code and calls the tools.

The code never reaches the browser. The page receives only the redirect to the assistant, and the assistant needs its own PKCE verifier to redeem the authorization code in it. The address and email limits of a normal sign-in still apply. Every sign-in with a reviewer address logs the `Reviewer instant login used` warning with the address and `via: mcp`, and sends it to the alert channel, which groups repeats of one warning within 15 minutes (`ALERT_WARNING_DEDUPE_WINDOW`).

## Before the review

1. Pick a new address for this review, on a domain whose mailbox you read, for example `mcp-review-2027-01@withlily.app`. A link sent to it after the review window then lands in your mailbox and not with a stranger.
2. Seed the account. Run `APPLE_REVIEWER_EMAIL=<address> bun run --filter=@lily/db seed:apple-reviewer` from the repository root, with `DATABASE_URL` set to the target database. The script is the app store reviewer seed. Only the address matters here, and you can ignore the deep link it prints. It replaces the account's data on each run.
3. Add the address to `REVIEWER_EMAILS` on the API service, comma-separated with any other reviewer address. The API reads the list when it starts, so the change applies once the API restarts.
4. Sign in once yourself with the address from any MCP client, and run `list_plants`.
5. Give the reviewer the MCP URL, the address, the steps in [How the reviewer signs in](#how-the-reviewer-signs-in), and a few prompts to try, such as "Which of my plants need water today?" or "Log a watering for my Pothos".

## The seeded account

The seed gives the account the name `AppleReviewer`, six plants and four rooms:

- Plants: Monstera Deliciosa, Snake Plant, Fiddle Leaf Fig, Pothos, Peace Lily and Rubber Plant, in various health states.
- Rooms: Living Room, Bedroom, Bathroom and Balcony.
- Care logs, photos, achievements, chat history, notifications, two diagnoses and an active paid subscription, so that every tool has data to read.

## After the review

1. Remove the address from `REVIEWER_EMAILS`. Keep the list empty in production when no review is in progress.
2. Connections that the reviewer already made keep working after the address leaves the list. To end them, delete the account: the OAuth tables in `packages/db/src/schema/oauth.ts` delete their rows with the user.
