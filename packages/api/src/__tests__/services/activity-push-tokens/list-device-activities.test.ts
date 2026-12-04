import { createTestDeviceToken } from '@lily/api/__tests__/fixtures/device-tokens'
import { createMockActivityPushTokenRepository } from '@lily/api/__tests__/mocks/activity-push-token.repository'
import { createMockDeviceTokenRepository } from '@lily/api/__tests__/mocks/device-token.repository'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { listDeviceActivities } from '@lily/api/services/activity-push-tokens/endpoints/list-device-activities'
import { type ActivityPushToken, DeviceTokenNotFoundError } from '@lily/shared'
import { failureOf } from '@lily/shared/testing'
import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

const card = (overrides: Partial<ActivityPushToken>): ActivityPushToken => ({
  id: crypto.randomUUID(),
  userId: 'user-1',
  deviceTokenId: 'phone',
  kind: 'update',
  activityId: 'card-on-phone',
  token: 'update-token',
  status: 'active',
  startedAt: new Date('2026-12-04T05:33:20Z'),
  endsAt: null,
  lastConfirmedAt: null,
  lastFailedAt: null,
  lastStartSentAt: null,
  startActivityId: null,
  startConfirmedAt: null,
  updatedAt: new Date('2026-12-04T05:33:20Z'),
  ...overrides,
})

const devices = createMockDeviceTokenRepository([
  createTestDeviceToken({ id: 'phone', userId: 'user-1' }),
  createTestDeviceToken({ id: 'tablet', userId: 'user-1' }),
  createTestDeviceToken({ id: 'phone-of-user-2', userId: 'user-2' }),
])

const heldFor = (
  deviceTokenId: string,
  tokens: ActivityPushToken[],
  userId = 'user-1'
) =>
  Effect.runPromiseExit(
    listDeviceActivities({ deviceTokenId }).pipe(
      Effect.provide(
        Layer.mergeAll(
          createMockActivityPushTokenRepository({ tokens }),
          devices,
          createMockCurrentUser({ id: userId })
        )
      )
    )
  )

describe('listDeviceActivities', () => {
  it('lists the running card of the device and not the one on the user’s other device', async () => {
    const exit = await heldFor('phone', [
      card({}),
      card({ deviceTokenId: 'tablet', activityId: 'card-on-tablet' }),
    ])

    expect(exit).toStrictEqual(
      await Effect.runPromiseExit(
        Effect.succeed({ activityIds: ['card-on-phone'] })
      )
    )
  })

  it('lists no card that ended or expired, and no push-to-start token', async () => {
    const exit = await heldFor('phone', [
      card({ status: 'ended' }),
      card({ status: 'expired', activityId: 'card-expired' }),
      card({ kind: 'start', activityId: null }),
    ])

    expect(exit).toStrictEqual(
      await Effect.runPromiseExit(Effect.succeed({ activityIds: [] }))
    )
  })

  it('lists no card another user left on a device that changed hands', async () => {
    const exit = await heldFor('phone', [
      card({ userId: 'user-2', activityId: 'card-of-user-2' }),
    ])

    expect(exit).toStrictEqual(
      await Effect.runPromiseExit(Effect.succeed({ activityIds: [] }))
    )
  })

  it("answers another user's device like a device that does not exist", async () => {
    const tokens = [
      card({
        userId: 'user-2',
        deviceTokenId: 'phone-of-user-2',
        activityId: 'card-of-user-2',
      }),
    ]

    const foreign = await heldFor('phone-of-user-2', tokens)
    const missing = await heldFor('no-such-device', tokens)

    expect(failureOf(foreign)).toBeInstanceOf(DeviceTokenNotFoundError)
    expect(failureOf(foreign)).toStrictEqual(failureOf(missing))
  })
})
