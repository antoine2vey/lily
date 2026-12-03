import type { ZoneName } from '@lily/shared'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useQueryClient } from '@tanstack/react-query'
import { Data, Effect, Option, Result } from 'effect'
import { useEffect } from 'react'
import { AppState } from 'react-native'
import { runApiEffect } from '@/utils/client'
import { deviceZone } from '@/utils/notifications'

class ReportedZoneStorageError extends Data.TaggedError(
  'ReportedZoneStorageError'
)<{ readonly cause: unknown }> {}

const reportedZoneKey = (userId: string) => `@lily/reported_zone/${userId}`

// The number of the last report sent for each account in this process.
const lastReport = new Map<string, number>()

const storage = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new ReportedZoneStorageError({ cause }),
  })

/**
 * Moves the account to `zone` when it differs from the zone this device last
 * reported for the account, and says whether it moved. Comparing with the last
 * report, not with the account zone, keeps a zone the user picked in the
 * settings until the device itself changes zone.
 *
 * The record is cleared before the request and holds a zone only once the
 * reply to the last report sent confirmed it. A failed or lost reply, or an
 * app killed before the reply, leaves it clear. A reply to a report that a
 * newer one replaced clears it too, since the server may have applied either
 * one last. A clear record makes the next activation send again.
 */
const followDeviceZone = (
  userId: string,
  zone: ZoneName
): Effect.Effect<boolean> => {
  const key = reportedZoneKey(userId)
  return Effect.gen(function* () {
    const reported = yield* storage(() => AsyncStorage.getItem(key))
    if (reported === zone) return false
    yield* storage(() => AsyncStorage.removeItem(key))
    const report =
      Option.getOrElse(Option.fromNullishOr(lastReport.get(userId)), () => 0) +
      1
    lastReport.set(userId, report)
    const updated = yield* Effect.promise(() =>
      runApiEffect('users', 'updateUserSettings', {
        payload: { timezone: zone },
      })
    )
    if (Result.isFailure(updated)) return false
    if (lastReport.get(userId) !== report) {
      yield* storage(() => AsyncStorage.removeItem(key))
      return false
    }
    yield* storage(() => AsyncStorage.setItem(key, zone))
    return true
  }).pipe(
    Effect.catchTag('ReportedZoneStorageError', () => Effect.succeed(false))
  )
}

/**
 * Keeps the account zone on the device zone while `userId` is signed in,
 * checked when the session opens and whenever the app becomes active. The
 * account zone sets care days, reminder times and picked vacation and
 * delegation days, so a move refetches every query.
 */
export function useFollowDeviceZone(userId: string | undefined) {
  const queryClient = useQueryClient()

  useEffect(() => {
    if (userId === undefined) return
    const follow = (zone: ZoneName) =>
      Effect.runFork(
        followDeviceZone(userId, zone).pipe(
          Effect.tap((moved) =>
            moved
              ? Effect.forkDetach(
                  Effect.promise(() => queryClient.invalidateQueries())
                )
              : Effect.void
          )
        )
      )
    const followDevice = () =>
      Option.match(deviceZone(), { onNone: () => undefined, onSome: follow })
    followDevice()
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') followDevice()
    })
    return () => subscription.remove()
  }, [userId, queryClient])
}
