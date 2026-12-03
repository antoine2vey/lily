import { ActivityPushTokenRepository } from '@lily/api/repositories/activity-push-token.repository'
import { Effect, Option } from 'effect'
import type { SqlError } from 'effect/sql/SqlError'

// APNs returned a terminal token error (BadDeviceToken / Unregistered) for a
// push-to-start. End the orphan start-token row so the next care send takes
// the start path and the device can re-register a fresh token. A row that
// already holds a fresh token stays active.
//
// We deliberately do NOT touch `device_tokens.is_active` here. That row drives
// REGULAR Expo pushes, which are independent of the APNs Live Activity token —
// a Live Activity `BadDeviceToken` says nothing about the Expo token's
// validity. Deactivating it used to silently suppress a user's regular
// notifications until the app happened to re-register. The Expo token's
// lifecycle is owned by registration (`upsertByToken`) and explicit
// unregister/logout (which deletes the row) — never by an LA-token failure.
//
// `claim` names the start whose claim on the device goes with it: APNs put no
// card on screen, so the next batch may start one.
export const retireRejectedStart = (
  deviceTokenId: string,
  token: string,
  claim: Option.Option<string>
): Effect.Effect<void, SqlError, ActivityPushTokenRepository> =>
  Effect.gen(function* () {
    const activityRepo = yield* ActivityPushTokenRepository
    yield* activityRepo.markStartTokenInvalidated(deviceTokenId, token)
    yield* Option.match(claim, {
      onNone: () => Effect.void,
      onSome: (activityId) =>
        activityRepo.releaseStartClaim(deviceTokenId, activityId),
    })
  })
