import type { ZoneName } from '@lily/shared'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useQueryClient } from '@tanstack/react-query'
import { Data, Effect, type Fiber, Option, Result } from 'effect'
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
 * settings until the device itself changes zone.
 */
const followDeviceZone = (
  userId: string,
  zone: ZoneName
): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const key = reportedZoneKey(userId)
    const reported = yield* storage(() => AsyncStorage.getItem(key))
    if (reported === zone) return false
    const updated = yield* Effect.promise(() =>
      runApiEffect('users', 'updateUserSettings', {
        payload: { timezone: zone },
      })
    ).pipe(Effect.timeoutOption(REPORT_TIMEOUT))
    if (!Option.exists(updated, Result.isSuccess)) return false
    yield* storage(() => AsyncStorage.setItem(key, zone))
    return true
  }).pipe(
    Effect.catchTag('ReportedZoneStorageError', () => Effect.succeed(false))
  )

interface Check {
  readonly zone: ZoneName
  readonly fiber: Fiber.Fiber<boolean>
}

/**
 * Keeps the account zone on the device zone while `userId` is signed in,
 * checked when the session opens and whenever the app becomes active. A check
 * for the zone already being reported is skipped, and a check for another zone
 * replaces it. The account zone sets care days, reminder times and picked
 * vacation and delegation days, so a move refetches every query.
 */
export function useFollowDeviceZone(userId: string | undefined) {
  const queryClient = useQueryClient()

  useEffect(() => {
    if (userId === undefined) return
    let checking = Option.none<Check>()
    const check = (zone: ZoneName) => {
      const running = Option.filter(
        checking,
        ({ fiber }) => fiber.pollUnsafe() === undefined
      )
      if (Option.exists(running, (current) => current.zone === zone)) return
      if (Option.isSome(running)) running.value.fiber.interruptUnsafe()
      checking = Option.some({
        zone,
        fiber: Effect.runFork(
          followDeviceZone(userId, zone).pipe(
            Effect.tap((moved) =>
              moved
                ? Effect.forkDetach(
                    Effect.promise(() => queryClient.invalidateQueries())
                  )
                : Effect.void
            )
          )
        ),
      })
    }
    const follow = () =>
      Option.match(deviceZone(), { onNone: () => undefined, onSome: check })
    follow()
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') follow()
    })
    return () => subscription.remove()
  }, [userId, queryClient])
}
