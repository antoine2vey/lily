import { mockDeviceTokens } from '@lily/api/__tests__/fixtures/device-tokens'
import { createMockDeviceTokenRepository } from '@lily/api/__tests__/mocks/device-token.repository'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { registerDeviceToken } from '@lily/api/services/device-tokens/endpoints/register-device-token'
import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

describe('registerDeviceToken', () => {
  const createTestLayer = (userId: string = 'user-1') =>
    Layer.mergeAll(
      createMockDeviceTokenRepository([...mockDeviceTokens]),
      createMockCurrentUser({ id: userId })
    )

  it('inserts a new device token when none exists', async () => {
    const result = await Effect.runPromise(
      registerDeviceToken({
        token: 'new-expo-token',
        platform: 'ios',
      }).pipe(Effect.provide(createTestLayer()))
    )

    expect(result.token).toBe('new-expo-token')
    expect(result.platform).toBe('ios')
    expect(result.userId).toBe('user-1')
    expect(result.isActive).toBe(true)
  })
})
