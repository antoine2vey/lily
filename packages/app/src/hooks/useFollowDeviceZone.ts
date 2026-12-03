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

// The client sets no timeout, and on Android its fetch waits forever.
const REPORT_TIMEOUT = '15 seconds'

const reportedZoneKey = (userId: string) => `@lily/reported_zone/${userId}`

const storage = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new ReportedZoneStorageError({ cause }),
  })

/**
 * Moves the account to `zone` when it differs from the zone this device last
 * reported for the account, and says whether it moved. Comparing with the last
 * report, not with the account zone, keeps a zone the user picked in the
 * settings until the device itself changes zone. Every reply writes its own
 * zone, so when two reports land out of order the record and the device
 * disagree and the next activation sends again.
 */
const followDeviceZone = (
  userId: string,
  zone: ZoneName
): Effect.Effect<boolean> => {
  const key = reportedZoneKey(userId)
  return Effect.gen(function* () {
    const reported = yield* storage(() => AsyncStorage.getItem(key))
    if (reported === zone) return false
    const updated = yield* Effect.promise(() =>
      runApiEffect('users', 'updateUserSettings', {
        payload: { timezone: zone },
      })
    )
    return Result.isSuccess(updated)
  }).pipe(
    Effect.timeoutOption(REPORT_TIMEOUT),
    Effect.flatMap((sent) =>
      Option.getOrElse(sent, () => false)
        ? Effect.as(
            storage(() => AsyncStorage.setItem(key, zone)),
            true
          )
        : Effect.succeed(false)
    ),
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
