import { createMockRateLimiterService } from '@lily/api/__tests__/mocks/rate-limiter.service'
import { CanopyRepository } from '@lily/api/repositories/canopy.repository'
import { previewCanopyInvite } from '@lily/api/services/canopy/endpoints/preview-canopy-invite'
import { RATE_LIMITS } from '@lily/api/services/rate-limiter/service'
import { failureOf } from '@lily/shared/testing'
import { Array as Arr, Effect, Layer, Logger } from 'effect'
import { describe, expect, it, vi } from 'vitest'

const noInvites = Layer.mock(CanopyRepository)({
  findInviteByTokenHash: () => Effect.succeed(null),
})

const previews = (
  headers: { readonly 'x-real-ip'?: string },
  count: number
) => {
  const layer = Layer.mergeAll(noInvites, createMockRateLimiterService())
  return Effect.runPromise(
    Effect.forEach(Arr.range(1, count), (i) =>
      previewCanopyInvite(`token-${i}`, headers).pipe(
        Effect.flip,
        Effect.map((error) => error._tag)
      )
    ).pipe(Effect.provide(layer))
  )
}

describe('previewCanopyInvite', () => {
  const { maxRequests } = RATE_LIMITS.CANOPY_INVITE_PREVIEW

  it('counts no previews that name no client address against one shared limit', async () => {
    const tags = await previews({}, maxRequests + 1)

    expect(new Set(tags)).toEqual(new Set(['CanopyInviteNotFoundError']))
  })

  it('refuses the preview past the minute quota of one address', async () => {
    const tags = await previews({ 'x-real-ip': '203.0.113.7' }, maxRequests + 1)

    expect(new Set(tags.slice(0, maxRequests))).toEqual(
      new Set(['CanopyInviteNotFoundError'])
    )
    expect(tags[maxRequests]).toBe('RateLimitExceededError')
  })

  it('still refuses one token previewed past its quota without an address', async () => {
    const exit = await Effect.runPromiseExit(
      Effect.forEach(Arr.range(1, maxRequests), () =>
        Effect.exit(previewCanopyInvite('token', {}))
      ).pipe(
        Effect.andThen(previewCanopyInvite('token', {})),
        Effect.provide(
          Layer.mergeAll(noInvites, createMockRateLimiterService())
        )
      )
    )

    expect(failureOf(exit)._tag).toBe('RateLimitExceededError')
  })

  it('warns once per process when a preview names no client address', async () => {
    vi.resetModules()
    const fresh = await import(
      '@lily/api/services/canopy/endpoints/preview-canopy-invite'
    )
    const warnings: Array<unknown> = []
    const capture = Logger.layer([
      Logger.make(({ logLevel, message }) => {
        if (logLevel === 'Warn') warnings.push(message)
      }),
    ])

    await Effect.runPromise(
      Effect.all([
        Effect.flip(fresh.previewCanopyInvite('a', {})),
        Effect.flip(fresh.previewCanopyInvite('b', {})),
        Effect.flip(
          fresh.previewCanopyInvite('c', { 'x-real-ip': '198.51.100.23' })
        ),
      ]).pipe(
        Effect.provide(
          Layer.mergeAll(noInvites, createMockRateLimiterService(), capture)
        )
      )
    )

    expect(warnings).toEqual([
      [
        'POST /canopy-invites/preview got no client address (x-real-ip), so previews count only against the limit of their token',
      ],
    ])
  })
})
