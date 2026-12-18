import { hashInviteToken } from '@lily/api/contexts/canopy'
import { CanopyRepository } from '@lily/api/repositories/canopy.repository'
import {
  RATE_LIMITS,
  RateLimiterService,
} from '@lily/api/services/rate-limiter/service'
import {
  CanopyInviteExpiredError,
  CanopyInviteNotFoundError,
  type CanopyInvitePreview,
  isFuture,
} from '@lily/shared'
import { clientAddress } from '@lily/shared/services/http/client-ip'
import { DateTime, Effect, Option } from 'effect'

// Once per process, so a deployment whose edge sets no `x-real-ip` says so
// without a line per preview.
const warnNoAddress = Effect.runSync(
  Effect.cached(
    Effect.logWarning(
      'POST /canopy-invites/preview got no client address (x-real-ip), so previews count only against the limit of their token'
    )
  )
)

export const previewCanopyInvite = Effect.fn(
  'CanopyService.previewCanopyInvite'
)(function* (
  token: string,
  headers: {
    readonly 'x-real-ip'?: string | undefined
    readonly 'cf-connecting-ip'?: string | undefined
  }
) {
  const rateLimiter = yield* RateLimiterService
  const repo = yield* CanopyRepository
  yield* Option.match(clientAddress(headers), {
    onNone: () => warnNoAddress,
    onSome: (address) =>
      rateLimiter.checkRateLimit(
        `canopy-invite-preview:${address}`,
        RATE_LIMITS.CANOPY_INVITE_PREVIEW
      ),
  })
  yield* rateLimiter.checkRateLimit(
    `canopy-invite-preview:token:${hashInviteToken(token)}`,
    RATE_LIMITS.CANOPY_INVITE_PREVIEW
  )

  const invite = yield* repo.findInviteByTokenHash(hashInviteToken(token))
  if (invite === null || invite.revokedAt !== null) {
    return yield* new CanopyInviteNotFoundError()
  }
  if (!isFuture(DateTime.makeUnsafe(invite.expiresAt))) {
    return yield* new CanopyInviteExpiredError()
  }
  return {
    canopyName: invite.canopyName,
    inviterName: invite.inviterName,
    memberCount: invite.memberCount,
    expiresAt: invite.expiresAt,
  } satisfies CanopyInvitePreview
})
