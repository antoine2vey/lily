import {
  DEFAULT_ZONE,
  type LanguageCode,
  type MetadataOf,
  NOTIFICATION_METADATA,
  type NotificationTopic,
  ZoneName,
} from '@lily/shared'
import {
  Array as Arr,
  Match,
  Option,
  pipe,
  Record as Rec,
  Schema,
  String as Str,
} from 'effect'
import * as Device from 'expo-device'
import * as Localization from 'expo-localization'
import * as Notifications from 'expo-notifications'
import type { Href, ImperativeRouter } from 'expo-router'
import { AppState, Platform } from 'react-native'
import {
  type ActiveActivity,
  endActivity as endLocalActivity,
  isPushToStartSupported,
  listActiveActivities,
  requestPushToStartToken,
  subscribeToActivityTokens,
  subscribeToPushToStartTokenUpdates,
} from '../../modules/expo-live-activity-lily/src'
import { apiEffectRunner } from './client'

// Configure how notifications appear when app is foregrounded
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
})

type NotificationPlatform = 'ios' | 'android' | 'web'

/**
 * Get the platform type for device token registration
 */
export function getPlatform(): NotificationPlatform {
  return pipe(
    Match.value(Platform.OS),
    Match.when('ios', () => 'ios' as const),
    Match.when('android', () => 'android' as const),
    Match.orElse(() => 'web' as const)
  )
}

/**
 * Request notification permissions and get the Expo push token
 * Returns null if not on a physical device or permissions are denied
 */
export async function getExpoPushToken(): Promise<string | null> {
  // Push notifications only work on physical devices
  if (!Device.isDevice) {
    console.log('Push notifications require a physical device')
    return null
  }

  const { status: existingStatus } = await Notifications.getPermissionsAsync()
  let finalStatus = existingStatus

  if (existingStatus !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync()
    finalStatus = status
  }

  if (finalStatus !== 'granted') {
    console.log('Push notification permission not granted')
    return null
  }

  try {
    const projectId = process.env.EXPO_PUBLIC_PROJECT_ID
    const tokenData = await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : {}
    )
    return tokenData.data
  } catch (error) {
    console.error('Failed to get push token:', error)
    return null
  }
}

// ============================================================================
// Live Activity token registration helpers.
//
// Two kinds of tokens flow through here:
//   1. push-to-start token (device-level, one per device, iOS 17.2+): lets
//      the server REMOTELY start an activity. Read on boot + on OS-initiated
//      rotation.
//   2. per-activity update token (one per running activity): lets the server
//      update/end a specific running activity. Fires after the server sent
//      a start push.
// ============================================================================

const postStartToken = async (
  deviceTokenId: string,
  startToken: string
): Promise<void> => {
  try {
    await apiEffectRunner('activityPushTokens', 'registerStartToken', {
      payload: { startToken, deviceTokenId },
    })
  } catch (err) {
    console.warn('Failed to register LA push-to-start token', err)
  }
}

const postActivityToken = async (
  deviceTokenId: string,
  activityId: string,
  startId: string,
  updateToken: string
): Promise<void> => {
  try {
    await apiEffectRunner('activityPushTokens', 'registerActivityToken', {
      payload: { activityId, startId, updateToken, deviceTokenId },
    })
  } catch (err) {
    console.warn('Failed to register LA activity token', err)
  }
}

// What apiEffectRunner throws for an answer with no tagged error: a request
// that did not get through, a route the API does not have, or an untagged
// error body, which it carries as JSON in `message`. It keeps no HTTP status.
const isUntaggedFailure = Schema.is(
  Schema.TaggedStruct('UnknownError', { message: Schema.String })
)

const decodeErrorBody = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ error: Schema.String }))
)

// The 404 of `endActivity` in the api (end-activity.ts): no row of the caller
// has that activity id. The 401 of that endpoint has the same shape.
const isActivityNotFound = (err: unknown): boolean =>
  isUntaggedFailure(err) &&
  Option.exists(
    decodeErrorBody(err.message),
    ({ error }) => error === 'activity not found'
  )

/**
 * Tell the server a card is gone: the app ended it, or the device no longer
 * shows it. Idempotent: the server answers 200 for a row that already ended,
 * and 404 when no row of the caller has that id, as when the device has
 * posted another card since.
 */
const postActivityEnded = async (activityId: string): Promise<void> => {
  try {
    await apiEffectRunner('activityPushTokens', 'endActivity', {
      params: { activityId },
    })
  } catch (err) {
    if (!isActivityNotFound(err)) {
      console.warn('Failed to tell server activity ended', err)
    }
  }
}

/**
 * The cards the server holds as running on this device. Empty when the
 * question fails, so a failure ends nothing. An untagged failure is an API
 * that cannot answer, such as one older than this build, which has no such
 * route. Only a tagged refusal is worth a warning.
 */
const fetchHeldActivityIds = async (
  deviceTokenId: string
): Promise<ReadonlyArray<string>> => {
  try {
    const { activityIds } = await apiEffectRunner(
      'activityPushTokens',
      'listDeviceActivities',
      { query: { deviceTokenId } }
    )
    return activityIds
  } catch (err) {
    if (!isUntaggedFailure(err)) {
      console.warn('Failed to fetch the LA cards the server holds', err)
    }
    return []
  }
}

// A card the device lists is on screen unless the user or the system removed
// it. A state this build does not know counts as on screen, so its row stays.
const isOnScreen = ({ state }: ActiveActivity): boolean => state !== 'dismissed'

// Only a running card takes updates. The token of an ended or dismissed card
// would reactivate a row the next card needs ended.
const isRunning = ({ state }: ActiveActivity): boolean =>
  state === 'active' || state === 'stale'

/**
 * Reconcile Live Activity state with the backend. Runs when a session is
 * restored or opened, which includes a launch iOS makes in the background,
 * and each time the app becomes active.
 *
 *   1. The server holds a card the device no longer shows → tell the server
 *      it ended. Nothing else tells the server when the user swipes a card
 *      away, and APNs keeps taking updates for it, so until then the server
 *      updates a card nobody sees and starts no other (#534). The swiped card is
 *      absent from `Activity.activities` or listed there as `dismissed`.
 *      Skipped on a launch in the background, where the device read can miss
 *      a card that is on screen.
 *
 *   2. iOS has a running activity AND user has due care tasks → re-register
 *      the update token (server might have lost it via DB reset, or this
 *      is the cold-start path where the token never got posted yet).
 *
 *   3. iOS has a running activity BUT user has no due tasks → end the
 *      activity locally via ActivityKit (bypasses APNs dismissal budget,
 *      guaranteed to work). Tell the server to mark the row ended too.
 *
 * The server is asked before the device is read. A card that starts in
 * between is then either absent from the answer or present in the read, so
 * step 1 never ends a card on screen. The other order would.
 *
 * Safe to call repeatedly.
 */
export async function reconcileLiveActivityTokens(
  deviceTokenId: string
): Promise<void> {
  if (Platform.OS !== 'ios') return
  try {
    // 'inactive' passes: a launch the user started can still be inactive
    // here, and the app-state listener fires only on a later change.
    const held =
      AppState.currentState === 'background'
        ? []
        : await fetchHeldActivityIds(deviceTokenId)
    const listed = await listActiveActivities()
    const onScreen = pipe(
      Arr.filter(listed, isOnScreen),
      Arr.map((a) => a.activityId)
    )
    for (const activityId of held) {
      if (!Arr.contains(onScreen, activityId)) {
        await postActivityEnded(activityId)
      }
    }
    const running = Arr.filter(listed, isRunning)
    if (running.length === 0) return

    // Ask the server whether there are any care tasks that still need doing.
    // If zero, iOS's activity is stale and should be dismissed locally — the
    // server-side end push may have been silently dropped by APNs' dismissal
    // budget, so we can't rely on it.
    let hasRemainingTasks = true
    try {
      const tasks = await apiEffectRunner('careTasks', 'getCareTasks', {
        query: { includeCanopy: 'true' },
      })
      hasRemainingTasks = tasks.overdue.length > 0 || tasks.today.length > 0
    } catch (err) {
      console.warn('Failed to fetch care tasks during reconcile', err)
      // Be conservative on fetch failure: assume there's work so we don't
      // accidentally dismiss a valid activity.
    }

    for (const a of running) {
      if (!hasRemainingTasks) {
        // End the activity on-device via ActivityKit. Bypasses APNs budget.
        await endLocalActivity(a.activityId)
        await postActivityEnded(a.activityId)
        continue
      }
      // Still work to do → make sure server has our current update token.
      if (a.pushToken) {
        void postActivityToken(
          deviceTokenId,
          a.activityId,
          a.startId,
          a.pushToken
        )
      }
    }
  } catch (err) {
    console.warn('Failed to reconcile LA tokens', err)
  }
}

/**
 * Register iOS Live Activity tokens with the backend.
 *
 * Returns an unsubscribe function that cleans up both event listeners. Safe
 * to call on non-iOS — it no-ops via the module shim.
 */
export async function registerLiveActivityTokens(
  deviceTokenId: string
): Promise<() => void> {
  if (Platform.OS !== 'ios') return () => {}

  // Push-to-start lifetime hook: fetch any current token, then subscribe
  // to OS rotations. Both paths hit the same backend endpoint which upserts.
  if (isPushToStartSupported()) {
    try {
      const current = await requestPushToStartToken()
      if (current) void postStartToken(deviceTokenId, current)
    } catch (err) {
      // iOS may launch us in the background (push-to-start wake-up) while the
      // device is locked → the keychain is inaccessible and the native read
      // throws "user interaction not allowed". Expected; the rotation
      // subscription below re-fires once the device unlocks.
      console.warn('push-to-start token unavailable (device locked?)', err)
    }
  }

  const unsubStart = subscribeToPushToStartTokenUpdates((tok) => {
    void postStartToken(deviceTokenId, tok)
  })

  const unsubActivity = subscribeToActivityTokens(
    ({ activityId, startId, pushToken }) => {
      if (pushToken) {
        void postActivityToken(deviceTokenId, activityId, startId, pushToken)
      }
    }
  )

  // Cold-start recovery: iOS may have started a Live Activity via push
  // while the app was killed. By the time we reach here, the activity is
  // already on the lock screen and its pushTokenUpdates stream has already
  // fired its initial emission — which we missed.
  await reconcileLiveActivityTokens(deviceTokenId)

  return () => {
    unsubStart()
    unsubActivity()
  }
}

interface PushData<M = MetadataOf<NotificationTopic>> {
  readonly plantIds: ReadonlyArray<string>
  readonly title: string
  readonly body: string
  readonly metadata: Option.Option<M>
}

const decodeTopic = Schema.decodeUnknownOption(
  Schema.Literals(Rec.keys(NOTIFICATION_METADATA))
)

const decodeStringOption = Schema.decodeUnknownOption(Schema.String)

const decodeString = (raw: unknown): string =>
  Option.getOrElse(decodeStringOption(raw), () => '')

const singlePlantId = (
  plantIds: ReadonlyArray<string>
): Option.Option<string> =>
  plantIds.length === 1 ? Arr.head(plantIds) : Option.none()

/**
 * Route to a plant screen (single plant) or care tab (multiple/none).
 */
const plantRoute = ({ plantIds }: PushData): Href =>
  Option.match(singlePlantId(plantIds), {
    onNone: () => '/(app)/(tabs)/care' as Href,
    onSome: (plantId) => `/(app)/plant/${plantId}` as Href,
  })

/**
 * Route to a plant screen (single plant) or plants tab (multiple/none).
 * For topics that are about plants but not about pending care tasks.
 */
const plantOrPlantsTabRoute = ({ plantIds }: PushData): Href =>
  Option.match(singlePlantId(plantIds), {
    onNone: () => '/(app)/(tabs)/plants' as Href,
    onSome: (plantId) => `/(app)/plant/${plantId}` as Href,
  })

/**
 * Route to a delegation detail screen, or the delegations list as fallback.
 */
const delegationRoute = ({
  metadata,
}: PushData<MetadataOf<'delegation_request'>>): Href =>
  Option.match(metadata, {
    onNone: () => '/(app)/delegations' as Href,
    onSome: ({ delegationId }) => `/(app)/delegation/${delegationId}` as Href,
  })

const TOPIC_ROUTES: {
  readonly [T in NotificationTopic]: (
    push: PushData<MetadataOf<T>>
  ) => Href | null
} = {
  // Care reminders — single plant → plant screen, multiple/none → care tab
  watering_reminder: plantRoute,
  fertilization_reminder: plantRoute,
  misting_reminder: plantRoute,
  repotting_reminder: plantRoute,
  overdue_reminder: plantRoute,
  photo_reminder: plantRoute,

  // Social — new follower → profile of the person who followed
  new_follower: ({ metadata }) =>
    Option.match(metadata, {
      onNone: () => null,
      onSome: ({ senderId }) => `/(app)/public-profile/${senderId}` as Href,
    }),

  // Social — nudge → care tab
  nudge_to_water: () => '/(app)/(tabs)/care' as Href,

  // Delegation topics → delegation detail or list fallback
  delegation_request: delegationRoute,
  delegation_accepted: delegationRoute,
  delegation_rejected: delegationRoute,
  delegation_canceled: delegationRoute,
  delegation_activated: delegationRoute,
  delegation_completed: delegationRoute,

  // Canopy membership → the Canopy screen, which shows the empty state to a
  // removed member
  canopy_member_joined: () => '/(app)/canopy' as Href,
  canopy_member_removed: () => '/(app)/canopy' as Href,
  canopy_member_left: () => '/(app)/canopy' as Href,

  canopy_invitation: ({ metadata }) =>
    Option.match(metadata, {
      onNone: () => null,
      onSome: ({ invitationId }) =>
        `/(app)/canopy-invitation/${invitationId}` as Href,
    }),

  // Daily tip → tip modal with content
  daily_tip: ({ title, body }) =>
    `/(app)/tip?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}` as Href,

  // Engagement — inactivity → plants tab
  inactivity_nudge: () => '/(app)/(tabs)/plants' as Href,

  // Engagement — milestone → achievements
  plant_parent_milestone: () => '/(app)/achievements' as Href,

  // Gift — navigate to plants tab
  gift_subscription: () => '/(app)/(tabs)/plants' as Href,

  // Resubscribe nudge — navigate to upgrade screen
  resubscribe_nudge: () => '/(app)/subscription/upgrade' as Href,

  // Streaks — at risk → care tab (finish today's tasks), milestone →
  // achievements
  streak_at_risk: () => '/(app)/(tabs)/care' as Href,
  streak_milestone: () => '/(app)/achievements' as Href,

  // Weekly recap → home tab overview
  weekly_recap: () => '/(app)/(tabs)' as Href,

  // Subscription lifecycle — trial ending → subscription management,
  // approaching plant limit → upgrade screen
  trial_ending: () => '/(app)/subscription' as Href,
  approaching_limit: () => '/(app)/subscription/upgrade' as Href,

  // Anniversary — single plant → plant screen, otherwise plants tab
  // (not the care tab: an anniversary has no pending care task)
  plant_anniversary: plantOrPlantsTabRoute,
}

const routeTopic = <T extends NotificationTopic>(
  topic: T,
  data: Record<string, unknown>
): Href | null =>
  TOPIC_ROUTES[topic]({
    plantIds: pipe(
      decodeString(data.plantIds),
      Str.split(','),
      Arr.filter(Str.isNonEmpty)
    ),
    title: decodeString(data.title),
    body: decodeString(data.body),
    metadata: Schema.decodeUnknownOption(NOTIFICATION_METADATA[topic])(data),
  })

/**
 * Resolve the deep-link route for a notification based on its topic and data.
 * Returns null when no navigation should occur (e.g. unknown topic).
 */
export const resolveNotificationRoute = (
  data: Record<string, unknown>
): Href | null =>
  pipe(
    decodeTopic(data.topic),
    Option.match({
      onNone: () => null,
      onSome: (topic) => routeTopic(topic, data),
    })
  )

// Whether the cold-start notification response has been consumed this JS
// session. setupNotificationListeners re-runs on auth-state changes; only
// the first call may route the launch tap, otherwise re-auth would
// re-navigate to an old destination.
let coldStartResponseHandled = false

// Identifiers of notification responses already routed. A tap can surface
// through both getLastNotificationResponseAsync and the response listener —
// dedupe so it never navigates twice.
const handledResponseIds = new Set<string>()

const routeNotificationResponse = (
  router: ImperativeRouter,
  response: Notifications.NotificationResponse
): void => {
  const id = response.notification.request.identifier
  if (handledResponseIds.has(id)) return

  const data = response.notification.request.content.data
  if (!data) return

  const route = resolveNotificationRoute(data as Record<string, unknown>)
  if (route) {
    handledResponseIds.add(id)
    router.push(route)
  }
}

/**
 * Set up notification interaction listeners
 * Returns a cleanup function to remove the listeners
 */
export function setupNotificationListeners(
  router: ImperativeRouter
): () => void {
  // Cold start: a tap that launches the app from a killed state fires
  // before the listener below is registered, so it never receives the
  // response. expo-notifications replays it via
  // getLastNotificationResponseAsync — route it exactly once per launch.
  if (!coldStartResponseHandled) {
    coldStartResponseHandled = true
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response) {
        routeNotificationResponse(router, response)
      }
    })
  }

  // Handle notification tap when app is backgrounded/closed
  const responseSubscription =
    Notifications.addNotificationResponseReceivedListener((response) => {
      routeNotificationResponse(router, response)
    })

  // Handle notifications received while app is foregrounded
  const notificationSubscription =
    Notifications.addNotificationReceivedListener((notification) => {
      console.log('Notification received:', notification.request.content.title)
    })

  return () => {
    responseSubscription.remove()
    notificationSubscription.remove()
  }
}

/**
 * The device's IANA timezone in canonical form ("Asia/Calcutta" becomes
 * "Asia/Kolkata"), or none when the device reports none or an unknown one.
 */
export function deviceZone(): Option.Option<ZoneName> {
  try {
    return pipe(
      Option.fromNullishOr(Intl.DateTimeFormat().resolvedOptions().timeZone),
      Option.flatMap(Schema.decodeUnknownOption(ZoneName))
    )
  } catch {
    return Option.none()
  }
}

/** `deviceZone`, or UTC when the device reports none or an unknown one. */
export const getDeviceTimezone = (): ZoneName =>
  Option.getOrElse(deviceZone(), () => DEFAULT_ZONE)

/**
 * Get the device's preferred language as a supported LanguageCode.
 * Falls back to 'en' if the device language is not supported.
 */
export const getDeviceLanguage = (): LanguageCode =>
  pipe(
    Arr.head(Localization.getLocales()),
    Option.flatMap((locale) => Option.fromNullishOr(locale.languageCode)),
    Option.match({
      onNone: () => 'en' as const,
      onSome: (code) =>
        pipe(
          Match.value(code),
          Match.when('fr', () => 'fr' as const),
          Match.when('en', () => 'en' as const),
          Match.orElse(() => 'en' as const)
        ),
    })
  )
