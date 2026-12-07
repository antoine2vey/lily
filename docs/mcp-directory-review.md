# MCP directory review

A directory that lists MCP servers sends a reviewer who connects an assistant to `https://mcp.withlily.app/mcp` and signs in. The reviewer has no access to a Lily mailbox, so the sign-in must finish without the magic link email. This sheet is the procedure for every directory and every OAuth client, whether the client registers itself or names a client ID metadata document. Nothing in the server depends on which directory sends the reviewer.

## How the reviewer signs in

An address on the API's `REVIEWER_EMAILS` list signs in without an email. The same list lets an app store reviewer into the app.

1. The assistant opens the Lily consent page. The page shows where the authorization goes and lists the scopes the assistant asked for.
2. The reviewer enters the reviewer address and selects **Send magic link**.
3. The API makes the sign-in code but sends no email. It gives the code to the MCP server, which trades it for the reviewer's session at once.
4. The page sends the browser back to the assistant, as the emailed link would. The assistant exchanges the authorization code and calls the tools.

The code never reaches the browser. The page receives only the redirect to the assistant, and the assistant needs its own PKCE verifier to redeem the authorization code in it. The address and email limits of a normal sign-in still apply.

Every sign-in with a reviewer address logs a warning and sends it to the alert channel. The summary names the path and the address, as in `Reviewer instant login used (mcp): <address>`, and the app's sign-in reports `(app)`. The channel groups repeats of one summary within 15 minutes (`ALERT_WARNING_DEDUPE_WINDOW`), so it reports each address on each path at least once in that window. The log has every use.

## What the address opens

While the address is on `REVIEWER_EMAILS`, the address is the credential. Anyone who knows it can sign in to the reviewer account from their own OAuth client, with no mailbox and with any scopes. The consent page also shows whether an address is on the list. A listed address goes straight back to the assistant, and any other address waits for an email. So:

- Make the address hard to guess. Give it a random part, and never reuse it for another review.
- Keep the list set only while the review runs. Clear it as soon as the review ends.
- Watch the alert channel for the address while it is listed. The alert is the signal that someone used it. Your own test sign-in in step 4 alerts too, so expect one alert for it.

## Before the review

1. Pick a new address for this review, on a domain whose mailbox you read, with a random part, for example `mcp-review-<8 random characters>@withlily.app`. `openssl rand -hex 4` gives the random part. Write the whole address in lower case. The sign-in compares addresses in lower case, and the seed stores the address as you give it, so an address with a capital letter signs the reviewer in to a new, empty account. A link sent to the address after the review window lands in your mailbox and not with a stranger.
2. Seed the account. From a shell on your own machine, at the repository root, run `APPLE_REVIEWER_EMAIL=<address> bun run --filter=@lily/db seed:apple-reviewer` with `DATABASE_URL` set to the target database. Do not run it in CI. The script is the app store reviewer seed, and it prints a sign-in link that works for one year, which a CI log would keep. Only the address matters here, and the reviewer does not need the link. The script replaces the account's data on each run.

   The script names the account `AppleReviewer`, and no two accounts can share a name. While another account holds that name, the script stops with `users_name_unique` and writes nothing. That account can be the app store reviewer account or the account of an earlier review. Rename the account that holds the name, then run the seed again. Run this against the target database, with `<address>` the address you are seeding, in lower case:

   ```sql
   UPDATE users SET name = 'AppleReviewer_' || left(id::text, 8) WHERE name = 'AppleReviewer' AND email <> '<address>';
   ```

   The rename changes only the account's handle. Its sign-in, its data and its connections stay as they were. Never delete the app store reviewer account to free the name, because App Review signs in to it.

   The block runs both ways. While this review's account holds the name, a seed of the app store reviewer address stops with `users_name_unique` too. Run the same `UPDATE` with the app store reviewer address in place of `<address>`, and that seed passes. So neither review breaks the other.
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
2. Delete the sign-in links of the address. The seed's link works for one year, and leaving the list does not void it. Run this against the target database, with the address in lower case:

   ```sql
   DELETE FROM magic_links WHERE email = '<address>';
   ```

3. Delete the account of this review's address. Connections that the reviewer already made keep working after the address leaves the list. Run this against the target database, with the address in lower case:

   ```sql
   DELETE FROM users WHERE email = '<address>';
   ```

   This ends the reviewer's connection. The OAuth tables in `packages/db/src/schema/oauth.ts` delete their rows with the user, so the client's access token then gets 401 and its refresh token gets `invalid_grant`. Delete only this review's address, never the app store reviewer account.
