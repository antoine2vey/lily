import { createMockGiftCodeRepository } from '@lily/api/__tests__/mocks/gift-code.repository'
import { createMockRateLimiterService } from '@lily/api/__tests__/mocks/rate-limiter.service'
import { MockSqlClientLive } from '@lily/api/__tests__/mocks/sql-client'
import { createMockSubscriptionRepository } from '@lily/api/__tests__/mocks/subscription.repository'
import type { GiftCodeRecord } from '@lily/api/repositories/gift-code.repository'
import type { CreateSubscriptionData } from '@lily/api/repositories/subscription.repository'
import { redeemGiftCode } from '@lily/api/services/subscriptions/endpoints/redeem-gift-code'
import type { giftCodeRedemptions } from '@lily/db/schema'
import { failureOf } from '@lily/shared/testing'
import { Cause, Effect, Exit, Layer, Option } from 'effect'
import { describe, expect, it } from 'vitest'

type Redemption = typeof giftCodeRedemptions.$inferSelect

const activeCode: GiftCodeRecord = {
  id: 'code-1',
  code: 'TESTCODE',
  duration: '1m',
  maxUsages: 100,
  currentUsages: 5,
  isActive: true,
  expiresAt: null,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
}

const inactiveCode: GiftCodeRecord = {
  ...activeCode,
  id: 'code-inactive',
  code: 'INACTIVE',
  isActive: false,
}

const expiredCode: GiftCodeRecord = {
  ...activeCode,
  id: 'code-expired',
  code: 'EXPIRED',
  expiresAt: new Date('2020-01-01'),
}

const exhaustedCode: GiftCodeRecord = {
  ...activeCode,
  id: 'code-exhausted',
  code: 'EXHAUSTED',
  maxUsages: 10,
  currentUsages: 10,
}

const allCodes = [activeCode, inactiveCode, expiredCode, exhaustedCode]

const baseLayers = (
  opts: {
    codes?: readonly GiftCodeRecord[]
    redemptions?: readonly Redemption[]
    onClaimUsage?: (id: string) => void
    onCreateRedemption?: (giftCodeId: string, userId: string) => void
    onCreate?: (data: CreateSubscriptionData) => void
  } = {}
) =>
  Layer.mergeAll(
    createMockGiftCodeRepository({
      codes: opts.codes ?? allCodes,
      ...(opts.redemptions !== undefined
        ? { redemptions: opts.redemptions }
        : {}),
      ...(opts.onClaimUsage !== undefined
        ? { onClaimUsage: opts.onClaimUsage }
        : {}),
      ...(opts.onCreateRedemption !== undefined
        ? { onCreateRedemption: opts.onCreateRedemption }
        : {}),
    }),
    createMockSubscriptionRepository({
      ...(opts.onCreate !== undefined ? { onCreate: opts.onCreate } : {}),
    }),
    MockSqlClientLive,
    createMockRateLimiterService()
  )

describe('redeemGiftCode', () => {
  it('should fail when code not found', async () => {
    const result = await Effect.runPromiseExit(
      redeemGiftCode('user-1', 'NOTREAL').pipe(Effect.provide(baseLayers()))
    )

    expect(failureOf(result)._tag).toBe('GiftCodeNotFoundError')
  })

  it('throttles guessing after five attempts in the window', async () => {
    const layers = baseLayers()
    const attempt = (code: string) =>
      Effect.runPromiseExit(
        redeemGiftCode('user-1', code).pipe(Effect.provide(layers))
      )
    const tagOf = (exit: Exit.Exit<unknown, { readonly _tag: string }>) =>
      Exit.match(exit, {
        onSuccess: () => 'success',
        onFailure: (cause) =>
          Option.match(Cause.findErrorOption(cause), {
            onNone: () => 'defect',
            onSome: (error) => error._tag,
          }),
      })

    const tags = []
    for (const guess of ['A', 'B', 'C', 'D', 'E', 'TESTCODE']) {
      tags.push(tagOf(await attempt(guess)))
    }

    expect(tags).toEqual([
      'GiftCodeNotFoundError',
      'GiftCodeNotFoundError',
      'GiftCodeNotFoundError',
      'GiftCodeNotFoundError',
      'GiftCodeNotFoundError',
      'RateLimitExceededError',
    ])
  })

  it('should fail when code is inactive', async () => {
    const result = await Effect.runPromiseExit(
      redeemGiftCode('user-1', 'INACTIVE').pipe(Effect.provide(baseLayers()))
    )

    expect(failureOf(result)._tag).toBe('GiftCodeInactiveError')
  })

  it('should fail when code is expired', async () => {
    const result = await Effect.runPromiseExit(
      redeemGiftCode('user-1', 'EXPIRED').pipe(Effect.provide(baseLayers()))
    )

    expect(failureOf(result)._tag).toBe('GiftCodeExpiredError')
  })
})
