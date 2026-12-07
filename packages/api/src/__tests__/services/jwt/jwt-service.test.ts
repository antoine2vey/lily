import { mockAdminJWTPayload } from '@lily/api/__tests__/fixtures/jwt'
import { createMockJWTService } from '@lily/api/__tests__/mocks/jwt.service'
import { JWTService, JWTServiceLive } from '@lily/api/services/jwt/service'
import { failureOf } from '@lily/shared/testing'
import { ConfigProvider, Effect, Layer, Option } from 'effect'
import * as jose from 'jose'
import { describe, expect, it } from 'vitest'

const testConfigProvider = ConfigProvider.fromUnknown({
  JWT_SECRET: 'test-secret-key-for-testing-purposes-only',
  JWT_ISSUER: 'lily-test',
  JWT_ACCESS_TOKEN_EXPIRY: '15m',
})

const JWTServiceTestLive = JWTServiceLive.pipe(
  Layer.provide(ConfigProvider.layer(testConfigProvider))
)

describe('JWTService', () => {
  describe('signAccessToken', () => {
    it('should generate valid JWT', async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const jwtService = yield* JWTService
          return yield* jwtService.signAccessToken({
            userId: 'user-1',
            email: 'test@example.com',
            role: 'user',
            status: 'active',
            scopes: Option.none(),
          })
        }).pipe(Effect.provide(JWTServiceTestLive))
      )

      expect(result).toBeDefined()
      expect(typeof result).toBe('string')
      expect(result.split('.')).toHaveLength(3) // JWT has 3 parts
    })

    it('should fail with JWTError on error (mock)', async () => {
      const result = await Effect.runPromiseExit(
        Effect.gen(function* () {
          const jwtService = yield* JWTService
          return yield* jwtService.signAccessToken({
            userId: 'user-1',
            email: 'test@example.com',
            role: 'user',
            status: 'active',
            scopes: Option.none(),
          })
        }).pipe(Effect.provide(createMockJWTService({ shouldFailSign: true })))
      )

      expect(failureOf(result)).toMatchObject({
        _tag: 'JWTError',
        message: 'Failed to sign token',
      })
    })
  })

  describe('verifyAccessToken', () => {
    it.each([
      ['malformed', 'not-a-valid-jwt'],
      ['alg none', 'eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.'],
    ])(
      'rejects a %s token without naming the JWT library',
      async (_name, token) => {
        const exit = await Effect.runPromiseExit(
          Effect.gen(function* () {
            const jwtService = yield* JWTService
            return yield* jwtService.verifyAccessToken(token)
          }).pipe(Effect.provide(JWTServiceTestLive))
        )

        expect(failureOf(exit)).toMatchObject({
          _tag: 'JWTError',
          code: 'INVALID_TOKEN',
          message: 'Invalid token',
        })
      }
    )

    it('should return payload for valid token', async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const jwtService = yield* JWTService

          const token = yield* jwtService.signAccessToken({
            userId: 'user-1',
            email: 'test@example.com',
            role: 'user',
            status: 'active',
            scopes: Option.none(),
          })

          return yield* jwtService.verifyAccessToken(token)
        }).pipe(Effect.provide(JWTServiceTestLive))
      )

      expect(result.sub).toBe('user-1')
      expect(result.email).toBe('test@example.com')
      expect(result.role).toBe('user')
      expect(result.status).toBe('active')
    })

    it('writes no scope claim into the app token', async () => {
      const { claims, payload } = await Effect.runPromise(
        Effect.gen(function* () {
          const jwtService = yield* JWTService
          const token = yield* jwtService.signAccessToken({
            userId: 'user-1',
            email: 'test@example.com',
            role: 'user',
            status: 'active',
            scopes: Option.none(),
          })
          return {
            claims: jose.decodeJwt(token),
            payload: yield* jwtService.verifyAccessToken(token),
          }
        }).pipe(Effect.provide(JWTServiceTestLive))
      )

      expect(claims).not.toHaveProperty('scope')
      expect(payload).not.toHaveProperty('scope')
    })

    it('writes the scopes as one space-separated claim and reads them back', async () => {
      const { claims, payload } = await Effect.runPromise(
        Effect.gen(function* () {
          const jwtService = yield* JWTService
          const token = yield* jwtService.signAccessToken({
            userId: 'user-1',
            email: 'test@example.com',
            role: 'user',
            status: 'active',
            scopes: Option.some(['plants:read', 'plants:write']),
          })
          return {
            claims: jose.decodeJwt(token),
            payload: yield* jwtService.verifyAccessToken(token),
          }
        }).pipe(Effect.provide(JWTServiceTestLive))
      )

      expect(claims.scope).toBe('plants:read plants:write')
      expect(payload.scope).toEqual(['plants:read', 'plants:write'])
    })

    it('should fail with EXPIRED_TOKEN for expired token (mock)', async () => {
      const result = await Effect.runPromiseExit(
        Effect.gen(function* () {
          const jwtService = yield* JWTService
          return yield* jwtService.verifyAccessToken('expired-token')
        }).pipe(
          Effect.provide(
            createMockJWTService({
              shouldFailVerify: true,
              verifyErrorCode: 'EXPIRED_TOKEN',
            })
          )
        )
      )

      expect(failureOf(result)).toMatchObject({
        _tag: 'JWTError',
        code: 'EXPIRED_TOKEN',
      })
    })

    it('should fail with INVALID_TOKEN for malformed token (mock)', async () => {
      const result = await Effect.runPromiseExit(
        Effect.gen(function* () {
          const jwtService = yield* JWTService
          return yield* jwtService.verifyAccessToken('not-a-valid-jwt')
        }).pipe(
          Effect.provide(
            createMockJWTService({
              shouldFailVerify: true,
              verifyErrorCode: 'INVALID_TOKEN',
            })
          )
        )
      )

      expect(failureOf(result)).toMatchObject({
        _tag: 'JWTError',
        code: 'INVALID_TOKEN',
      })
    })

    it('should fail when payload missing required fields', async () => {
      const result = await Effect.runPromiseExit(
        Effect.gen(function* () {
          const jwtService = yield* JWTService
          return yield* jwtService.verifyAccessToken('token-missing-fields')
        }).pipe(
          Effect.provide(createMockJWTService({ shouldFailVerify: true }))
        )
      )

      expect(failureOf(result)).toMatchObject({
        _tag: 'JWTError',
        code: 'INVALID_TOKEN',
      })
    })

    it('should verify admin token correctly (mock)', async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const jwtService = yield* JWTService
          return yield* jwtService.verifyAccessToken('admin-token')
        }).pipe(
          Effect.provide(
            createMockJWTService({
              verifyResult: mockAdminJWTPayload,
            })
          )
        )
      )

      expect(result.role).toBe('admin')
      expect(result.sub).toBe('admin-1')
    })
  })

  describe('generateRefreshToken', () => {
    it('should return UUID-based token', async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const jwtService = yield* JWTService
          return yield* jwtService.generateRefreshToken
        }).pipe(Effect.provide(JWTServiceTestLive))
      )

      expect(result).toBeDefined()
      expect(typeof result).toBe('string')
      // Should be 2 UUIDs concatenated (36 chars each without dashes = 32 * 2 = 64, with dashes = 72)
      expect(result.length).toBe(72)
    })

    it('should generate unique tokens on each call', async () => {
      const [token1, token2] = await Effect.runPromise(
        Effect.gen(function* () {
          const jwtService = yield* JWTService
          const t1 = yield* jwtService.generateRefreshToken
          const t2 = yield* jwtService.generateRefreshToken
          return [t1, t2] as const
        }).pipe(Effect.provide(JWTServiceTestLive))
      )

      expect(token1).not.toBe(token2)
    })
  })

  describe('hashRefreshToken', () => {
    it('should return consistent SHA-256 hash', async () => {
      const token = 'test-refresh-token'

      const [hash1, hash2] = await Effect.runPromise(
        Effect.gen(function* () {
          const jwtService = yield* JWTService
          const h1 = yield* jwtService.hashRefreshToken(token)
          const h2 = yield* jwtService.hashRefreshToken(token)
          return [h1, h2] as const
        }).pipe(Effect.provide(JWTServiceTestLive))
      )

      expect(hash1).toBe(hash2) // Same input = same hash
      expect(hash1.length).toBe(64) // SHA-256 produces 64 hex characters
    })

    it('should return different hashes for different tokens', async () => {
      const [hash1, hash2] = await Effect.runPromise(
        Effect.gen(function* () {
          const jwtService = yield* JWTService
          const h1 = yield* jwtService.hashRefreshToken('token-a')
          const h2 = yield* jwtService.hashRefreshToken('token-b')
          return [h1, h2] as const
        }).pipe(Effect.provide(JWTServiceTestLive))
      )

      expect(hash1).not.toBe(hash2)
    })

    it('should return hex string format', async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const jwtService = yield* JWTService
          return yield* jwtService.hashRefreshToken('any-token')
        }).pipe(Effect.provide(JWTServiceTestLive))
      )

      expect(result).toMatch(/^[a-f0-9]{64}$/)
    })
  })
})
