import { ActivityPushTokenRepository } from '@lily/api/repositories/activity-push-token.repository'
import type { DeviceTokenRepository } from '@lily/api/repositories/device-token.repository'
import { requireOwnDeviceToken } from '@lily/api/services/activity-push-tokens/helpers/require-own-device-token'
import { CurrentUser } from '@lily/api/services/auth/middleware.types'
import type {
  DeviceActivityListRequest,
  DeviceActivityListResponse,
  DeviceTokenNotFoundError,
} from '@lily/shared'
import { Array, Effect, Option, pipe } from 'effect'
import type { SqlError } from 'effect/sql/SqlError'

// The app ends every card listed here that its device no longer shows, so a
// card on another device of the user must never be listed.
export const listDeviceActivities = (
  request: DeviceActivityListRequest
): Effect.Effect<
  DeviceActivityListResponse,
  DeviceTokenNotFoundError | SqlError,
  ActivityPushTokenRepository | DeviceTokenRepository | CurrentUser
> =>
  Effect.gen(function* () {
    const repo = yield* ActivityPushTokenRepository
    const { id: userId } = yield* CurrentUser
    const deviceTokenId = yield* requireOwnDeviceToken(request.deviceTokenId)

    const cards = yield* repo.findActiveActivitiesByUserId(userId)
    return {
      activityIds: pipe(
        cards,
        Array.filter((card) => card.deviceTokenId === deviceTokenId),
        Array.flatMap((card) =>
          Option.toArray(Option.fromNullishOr(card.activityId))
        )
      ),
    }
  }).pipe(Effect.withSpan('ActivityPushTokensService.listDeviceActivities'))
