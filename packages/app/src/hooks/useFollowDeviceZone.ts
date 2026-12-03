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

const storage = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new ReportedZoneStorageError({ cause }),
  })

/**
 * Moves the account to the device zone when the device zone differs from the
 * one this device last reported for the account, and says whether it moved.
 * Comparing with the last report, not with the account zone, keeps a zone the
 * user picked in the settings until the device itself changes zone.
 */
const followDeviceZone = (userId: string): Effect.Effect<boolean> =>
  Option.match(deviceZone(), {
    onNone: () => Effect.succeed(false),
    onSome: (zone) =>
      Effect.gen(function* () {
        const key = reportedZoneKey(userId)
        const reported = yield* storage(() => AsyncStorage.getItem(key))
        if (reported === zone) return false
        const updated = yield* Effect.promise(() =>
          runApiEffect('users', 'updateUserSettings', {
            payload: { timezone: zone },
          })
        )
        if (Result.isFailure(updated)) return false
        yield* storage(() => AsyncStorage.setItem(key, zone))
        return true
      }).pipe(
        Effect.catchTag('ReportedZoneStorageError', () => Effect.succeed(false))
      ),
  })

/**
 * Keeps the account zone on the device zone while `userId` is signed in,
 * checked when the session opens and whenever the app becomes active, one
 * check at a time. The account zone sets care days, reminder times and picked
 * vacation and delegation days, so a move refetches every query.
 */
export function useFollowDeviceZone(userId: string | undefined) {
  const queryClient = useQueryClient()

  useEffect(() => {
    if (userId === undefined) return
    let following = false
    const follow = () => {
      if (following) return
      following = true
      Effect.runFork(
        Effect.flatMap(followDeviceZone(userId), (moved) =>
          moved
            ? Effect.promise(() => queryClient.invalidateQueries())
            : Effect.void
        ).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              following = false
            })
          )
        )
      )
    }
    follow()
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') follow()
    })
    return () => subscription.remove()
  }, [userId, queryClient])
}
