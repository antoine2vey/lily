import { ActivityPushTokenRepository } from '@lily/api/repositories/activity-push-token.repository'
import { CurrentUser } from '@lily/api/services/auth/middleware.types'
import { ActivityNotFoundError } from '@lily/shared'
import { Effect } from 'effect'
import type { SqlError } from 'effect/sql/SqlError'

export const endActivity = (
  activityId: string
): Effect.Effect<
  { message: string },
  ActivityNotFoundError | SqlError,
  ActivityPushTokenRepository | CurrentUser
> =>
  Effect.gen(function* () {
    const repo = yield* ActivityPushTokenRepository
    const { id: userId } = yield* CurrentUser

    const existing = yield* repo.findByActivityId(activityId)

    if (!existing || existing.userId !== userId) {
      return yield* new ActivityNotFoundError()
    }

    yield* repo.markEnded(activityId)
    return { message: 'ended' }
  }).pipe(Effect.withSpan('ActivityPushTokensService.endActivity'))
