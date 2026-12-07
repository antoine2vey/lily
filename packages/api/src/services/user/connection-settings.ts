import {
  CurrentGrant,
  Grant,
  InsufficientScopeError,
} from '@lily/api/services/auth/middleware.types'
import {
  ReminderSettingsReply,
  type UserSettings,
  type UserSettingsUpdateRequest,
} from '@lily/shared/user'
import { Array, Effect, Predicate, Record, Schema } from 'effect'
import { HttpServerResponse } from 'effect/http'

type Decisions<Settings> = {
  readonly [Key in keyof Settings]-?: NonNullable<Settings[Key]> extends
    | string
    | number
    | boolean
    ? boolean
    : Decisions<NonNullable<Settings[Key]>>
}

/**
 * Whether a `Connection` may set each key of `PUT /users/settings`. The
 * `account:write` consent text names reminder settings, so only those are
 * `true`. `tsc` fails on a settings key without a decision.
 */
const A_CONNECTION_MAY_SET: Decisions<UserSettingsUpdateRequest> = {
  name: false,
  firstName: false,
  lastName: false,
  bio: false,
  notifications: {
    careReminders: true,
    weeklyDigest: false,
    achievements: false,
    tips: false,
    productUpdates: false,
    ads: false,
    doNotDisturb: true,
    doNotDisturbStart: true,
    doNotDisturbEnd: true,
  },
  privacy: {
    publicProfile: false,
    shareGrowthData: false,
    personalizedTips: false,
  },
  timezone: false,
  preferredNotificationTime: true,
  language: false,
  temperatureUnit: false,
  weather: {
    enabled: false,
    latitude: false,
    longitude: false,
  },
}

type DecisionTree = { readonly [key: string]: boolean | DecisionTree }

const keysRefused = (
  decisions: DecisionTree,
  settings: Readonly<Record<string, unknown>>,
  parent: ReadonlyArray<string> = []
): ReadonlyArray<string> =>
  Array.flatMap(Record.toEntries(decisions), ([key, decision]) => {
    const value = settings[key]
    const path = Array.append(parent, key)
    if (value === undefined) return []
    if (Predicate.isBoolean(decision)) {
      return decision ? [] : [Array.join(path, '.')]
    }
    return Predicate.isReadonlyObject(value)
      ? keysRefused(decision, value, path)
      : [Array.join(path, '.')]
  })

/**
 * The settings, once the grant covers every key they set. The app sets any
 * key. A connection that sets a key outside `A_CONNECTION_MAY_SET` is refused
 * as `'app-only'`, before anything is written.
 */
export const settingsWithinGrant = (
  settings: UserSettingsUpdateRequest
): Effect.Effect<
  UserSettingsUpdateRequest,
  InsufficientScopeError,
  CurrentGrant
> =>
  Effect.gen(function* () {
    const refused = Grant.$match(yield* CurrentGrant, {
      App: (): ReadonlyArray<string> => [],
      Connection: () => keysRefused(A_CONNECTION_MAY_SET, settings),
    })
    if (Array.isReadonlyArrayNonEmpty(refused)) {
      return yield* new InsufficientScopeError({
        message: `A connected client cannot change ${Array.join(refused, ', ')}`,
        required: 'app-only',
      })
    }
    return settings
  })

/** The stored value of each key `sent` sets, in the shape it was sent. */
const asSent = (
  sent: Readonly<Record<string, unknown>>,
  stored: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> =>
  Record.fromEntries(
    Array.flatMap(Record.toEntries(sent), ([key, value]) => {
      const after = stored[key]
      if (value === undefined) return []
      return Predicate.isReadonlyObject(value) &&
        Predicate.isReadonlyObject(after)
        ? [[key, asSent(value, after)] as const]
        : [[key, after] as const]
    })
  )

/**
 * What `PUT /users/settings` answers. The app gets every setting. A
 * connection gets back only the keys it set, as stored, through
 * `ReminderSettingsReply`, so `account:write` never reads the email, the
 * location or another setting that `account:read` covers.
 */
export const settingsReply = (
  settings: UserSettingsUpdateRequest,
  stored: UserSettings
): Effect.Effect<
  UserSettings | HttpServerResponse.HttpServerResponse,
  never,
  CurrentGrant
> =>
  Effect.flatMap(CurrentGrant, (grant) =>
    Grant.$match(grant, {
      App: () =>
        Effect.succeed<UserSettings | HttpServerResponse.HttpServerResponse>(
          stored
        ),
      Connection: () =>
        Schema.decodeEffect(ReminderSettingsReply)(
          asSent(settings, stored)
        ).pipe(
          Effect.flatMap(HttpServerResponse.schemaJson(ReminderSettingsReply)),
          Effect.orDie
        ),
    })
  )
