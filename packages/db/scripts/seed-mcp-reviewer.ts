#!/usr/bin/env bun
/**
 * Seed the reviewer account of an MCP directory review with demo data.
 * Usage: MCP_REVIEWER_EMAIL=<address> bun run seed:mcp-reviewer
 *
 * The reviewer signs in through the `REVIEWER_EMAILS` allowlist, so the script
 * seeds no sign-in link. Each review uses a new address, so the handle comes
 * from the account's id and never collides with another reviewer account.
 * Procedure: docs/mcp-directory-review.md.
 */

import { DrizzleLive } from '@lily/db'
import { Config, Effect, Option, pipe, String as Str } from 'effect'
import { seedReviewer } from './seed-reviewer'

const program = Effect.gen(function* () {
  const email = yield* Config.NonEmptyString('MCP_REVIEWER_EMAIL')

  return yield* seedReviewer({
    label: 'MCP',
    email,
    username: (userId) => `McpReviewer_${pipe(userId, Str.slice(0, 8))}`,
    magicLink: Option.none(),
    store: 'APP_STORE',
    productId: 'lily_monthly',
  })
}).pipe(Effect.provide(DrizzleLive))

Effect.runPromise(program)
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('Error seeding MCP reviewer account:', error)
    process.exit(1)
  })
