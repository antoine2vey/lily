import { transactQuietly } from '@lily/api/kernel/transact'
import { ActivityPushTokenRepository } from '@lily/api/repositories/activity-push-token.repository'
import type { DeviceTokenRepository } from '@lily/api/repositories/device-token.repository'
import { requireOwnDeviceToken } from '@lily/api/services/activity-push-tokens/helpers/require-own-device-token'
import { CurrentUser } from '@lily/api/services/auth/middleware.types'
import { LA_CARD_LIFE } from '@lily/api/services/push/types'
import {
  type ActivityPushToken,
  ActivityStartMismatchError,
  type DeviceTokenNotFoundError,
  type RegisterActivityTokenRequest,
} from '@lily/shared'
import { DateTime, Effect, Option, pipe } from 'effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import type { SqlError } from 'effect/sql/SqlError'

export const registerActivityToken = (
  request: RegisterActivityTokenRequest
): Effect.Effect<
  ActivityPushToken,
  ActivityStartMismatchError | DeviceTokenNotFoundError | SqlError,
  | ActivityPushTokenRepository
  | DeviceTokenRepository
  | CurrentUser
  | SqlClient.SqlClient
> =>
  Effect.gen(function* () {
    const repo = yield* ActivityPushTokenRepository
    const { id: userId } = yield* CurrentUser
    const deviceTokenId = yield* requireOwnDeviceToken(request.deviceTokenId)

    const earlier = yield* repo.findByActivityId(request.activityId)

    const endsAt = DateTime.toDateUtc(
      DateTime.addDuration(DateTime.nowUnsafe(), LA_CARD_LIFE)
    )

    // Receiving an update token proves the start-token for this device
    // actually delivered. Stamp it so the eviction sweep spares it. The stamp
    // comes first because the upsert reads it, and both share a transaction:
    // the stamp locks the start row, so posts of one device write the update
    // row one after another, each upsert seeing the last commit (#536).
    const created = yield* transactQuietly(
      Effect.andThen(
        repo.markStartTokenConfirmed(userId, deviceTokenId, request.startId),
        repo.createActivity({
          userId,
          deviceTokenId,
          activityId: request.activityId,
          token: request.updateToken,
          endsAt,
          startId: request.startId,
        })
      )
    ).pipe(
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.fail(new ActivityStartMismatchError()),
          onSome: Effect.succeed,
        })
      )
    )

    // The device still shows a card whose update token APNs called dead.
    yield* pipe(
      Option.fromNullishOr(earlier),
      Option.flatMap(({ startedAt, lastFailedAt }) =>
        Option.map(Option.fromNullishOr(lastFailedAt), (endedAt) => ({
          startedAt,
          endedAt,
        }))
      ),
      Option.match({
        onNone: () => Effect.void,
        onSome: ({ startedAt, endedAt }) =>
          Effect.logWarning('[live-activity] LA card outlived its token').pipe(
            Effect.annotateLogs({
              activityId: request.activityId,
              deviceTokenId,
              startedAt: DateTime.formatIso(DateTime.makeUnsafe(startedAt)),
              endedAt: DateTime.formatIso(DateTime.makeUnsafe(endedAt)),
            })
          ),
      })
    )

    return created
  }).pipe(
    Effect.withSpan('ActivityPushTokensService.registerActivityToken', {
      attributes: { activityId: request.activityId },
    })
  )
