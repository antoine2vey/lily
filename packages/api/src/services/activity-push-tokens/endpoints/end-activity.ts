import { ActivityPushTokenRepository } from '@lily/api/repositories/activity-push-token.repository'
import { CurrentUser } from '@lily/api/services/auth/middleware.types'
import { Effect } from 'effect'
import type { SqlError } from 'effect/sql/SqlError'

interface EndActivityError {
  readonly error: string
}

// The app is telling us the activity is gone: it ended it itself, or the
// user swiped it off the lock screen and the device no longer shows it.
// Ownership is checked so a user can't mark another user's activity as ended.
export const endActivity = (
  activityId: string
): Effect.Effect<
  { message: string },
  EndActivityError | SqlError,
  ActivityPushTokenRepository | CurrentUser
> =>
  Effect.gen(function* () {
    const repo = yield* ActivityPushTokenRepository
    const { id: userId } = yield* CurrentUser

    const existing = yield* repo.findByActivityId(activityId)

    if (!existing || existing.userId !== userId) {
      return yield* Effect.fail<EndActivityError>({
        error: 'activity not found',
      })
    }

    yield* repo.markEnded(activityId)
    return { message: 'ended' }
  }).pipe(Effect.withSpan('ActivityPushTokensService.endActivity'))
