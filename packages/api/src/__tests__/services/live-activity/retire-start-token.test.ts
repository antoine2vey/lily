import { createMockActivityPushTokenRepository } from '@lily/api/__tests__/mocks/activity-push-token.repository'
import type { ActivityPushTokenRepository } from '@lily/api/repositories/activity-push-token.repository'
import { retireRejectedStart } from '@lily/api/services/live-activity/retire-start-token'
import { Effect, Option } from 'effect'
import { describe, expect, it } from 'vitest'

describe('retireRejectedStart', () => {
  it('requires only ActivityPushTokenRepository — never the device-token repo', async () => {
    // Regression guard for the cascade bug: retiring a dead LA start token must
    // NOT deactivate the shared Expo `device_token` (which drives regular
    // pushes). The explicit context type below is `ActivityPushTokenRepository`
    // ONLY — if anyone re-introduces a DeviceTokenRepository write into
    // retireRejectedStart, this assignment stops type-checking and CI's
    // `bun run tsc` gate fails.
    const program: Effect.Effect<void, unknown, ActivityPushTokenRepository> =
      retireRejectedStart('device-1', 'apns-start-token', Option.none())

    await Effect.runPromise(
      program.pipe(
        Effect.provide(createMockActivityPushTokenRepository({ tokens: [] }))
      )
    )

    expect(true).toBe(true)
  })
})
