import type { UserFixture } from '@lily/api/__tests__/fixtures/users'
import { createMockJWTService } from '@lily/api/__tests__/mocks/jwt.service'
import { createMockUserRepository } from '@lily/api/__tests__/mocks/user.repository'
import { validateUserFromToken } from '@lily/api/services/auth/user-validator'
import { ZoneName } from '@lily/shared'
import { failureOf } from '@lily/shared/testing'
import { Data, Effect, Layer, Redacted } from 'effect'
import { describe, expect, it } from 'vitest'

const mockUser: UserFixture = {
  id: 'user-123',
  email: 'test@example.com',
  name: 'Test User',
  firstName: null,
  lastName: null,
  emailVerified: true,
  image: null,
  bio: null,
  careReminders: true,
  weeklyDigest: true,
  achievementNotifications: true,
  tips: true,
  productUpdates: false,
  ads: false,
  doNotDisturb: false,
  doNotDisturbStart: '22:00',
  doNotDisturbEnd: '07:00',
  historyViewCount: 0,
  role: 'user',
  status: 'active',
  createdAt: new Date('2024-01-01'),
  updatedAt: new Date('2024-01-15'),
  timezone: ZoneName.make('UTC'),
  preferredNotificationTime: '09:00',
  publicProfile: true,
  shareGrowthData: true,
  personalizedTips: true,
  language: 'en',
  weatherEnabled: false,
  latitude: null,
  longitude: null,
  temperatureUnit: 'celsius',
  deletedAt: null,
  vacationStatus: 'none',
  vacationStart: null,
  vacationEnd: null,
}

class TestAuthError extends Data.TaggedError('TestAuthError')<{
  message: string
}> {}

describe('validateUserFromToken', () => {
  describe('successful validation', () => {
    it('should validate and return user profile for active user', async () => {
      const mockLayers = Layer.merge(
        createMockJWTService({
          verifyResult: {
            sub: 'user-123',
            email: 'test@example.com',
            role: 'user',
            status: 'active',
          },
        }),
        createMockUserRepository([mockUser])
      )

      const result = await Effect.runPromise(
        validateUserFromToken({
          token: Redacted.make('valid-token'),
          createError: (msg) => new TestAuthError({ message: msg }),
        }).pipe(Effect.provide(mockLayers))
      )

      expect(result.user.id).toBe('user-123')
      expect(result.profile.id).toBe('user-123')
      expect(result.profile.email).toBe('test@example.com')
      expect(result.profile.role).toBe('user')
      expect(result.profile.status).toBe('active')
    })
  })

  describe('admin validation', () => {
    it('should fail when requireAdmin but DB role is not admin', async () => {
      const mockLayers = Layer.merge(
        createMockJWTService({
          verifyResult: {
            sub: 'user-123',
            email: 'test@example.com',
            role: 'admin', // Token says admin, but DB says user
            status: 'active',
          },
        }),
        createMockUserRepository([mockUser]) // User has role 'user' in DB
      )

      const result = await Effect.runPromiseExit(
        validateUserFromToken({
          token: Redacted.make('valid-token'),
          createError: (msg) => new TestAuthError({ message: msg }),
          requireAdmin: true,
        }).pipe(Effect.provide(mockLayers))
      )

      expect(failureOf(result).message).toContain('Insufficient permissions')
    })
  })
})
