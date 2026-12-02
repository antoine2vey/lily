import { CareType } from '@lily/shared'
import { Data, Duration, Schema } from 'effect'

// How long APNs keeps trying to deliver a push-to-start to an offline phone.
// An update or an End names no expiration, so APNs stores it under its
// storage policy.
export const LA_START_EXPIRATION = Duration.hours(1)

// The longest a card can stay on screen after its start was sent: iOS keeps
// a Live Activity 8h, then up to 4h ended on the Lock Screen, and APNs may
// deliver the start up to LA_START_EXPIRATION late.
export const LA_CARD_LIFE = Duration.sum(
  Duration.hours(12),
  LA_START_EXPIRATION
)

// iOS interruption levels (mapped 1:1 onto APS `interruption-level`).
// `time-sensitive` breaks through Focus modes and appears prominently on
// the lock screen — requires the matching entitlement on the iOS app.
export const InterruptionLevel = Schema.Literals([
  'active',
  'critical',
  'passive',
  'time-sensitive',
])
export type InterruptionLevel = typeof InterruptionLevel.Type

export const PushMessage = Schema.Struct({
  to: Schema.String, // Expo push token
  title: Schema.String,
  body: Schema.String,
  data: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  sound: Schema.optional(Schema.Literal('default')),
  badge: Schema.optional(Schema.Finite),
  interruptionLevel: Schema.optional(InterruptionLevel),
})
export type PushMessage = typeof PushMessage.Type

const ExpoPushTicketErrorCode = Schema.Literals([
  'DeveloperError',
  'DeviceNotRegistered',
  'ExpoError',
  'InvalidCredentials',
  'MessageRateExceeded',
  'MessageTooBig',
  'ProviderError',
])

export const PushTicketErrorCode = Schema.Union([
  ExpoPushTicketErrorCode,
  Schema.Literals(['MalformedToken', 'Unknown']),
])
export type PushTicketErrorCode = typeof PushTicketErrorCode.Type

export const PushTicket = Schema.Union([
  Schema.Struct({
    id: Schema.String,
    status: Schema.Literal('ok'),
  }),
  Schema.Struct({
    id: Schema.String,
    status: Schema.Literal('error'),
    code: PushTicketErrorCode,
  }),
])
export type PushTicket = typeof PushTicket.Type

export const CareGroupContent = Schema.Struct({
  careType: CareType,
  count: Schema.Finite,
  firstPlantName: Schema.optional(Schema.String),
  // Localized verb for the care type ("Water", "Arroser") — server-rendered
  // because the widget extension has no access to i18next at runtime.
  label: Schema.String,
})
export type CareGroupContent = typeof CareGroupContent.Type

// Dynamic part of the activity — what the widget redraws on each update.
// `schemaVersion` must be read defensively on the Swift side so older
// builds can still render newer payloads.
export const LiveActivityContentState = Schema.Struct({
  schemaVersion: Schema.Finite,
  totalPlants: Schema.Finite,
  groups: Schema.Array(CareGroupContent),
  headline: Schema.String,
  subheadline: Schema.optional(Schema.String),
  // Punchy localized title rendered above the headline (e.g. "Your plants
  // miss you" / "Vos plantes vous réclament"). Server-rendered for i18n.
  title: Schema.String,
  // Care tasks the user has logged today; paired with the remaining-task count
  // it lets the widget render a progress bar without a second push round-trip.
  completedToday: Schema.Finite,
  updatedAt: Schema.DateFromString,
})
export type LiveActivityContentState = typeof LiveActivityContentState.Type

// Mirrors the Swift `CareTasksAttributes` struct. Name and shape must stay
// in sync with `packages/app/modules/expo-live-activity-lily/ios/CareTasksAttributes.swift`.
export const CARE_TASKS_ATTRIBUTES_TYPE = 'CareTasksAttributes' as const
export const CareTasksAttributes = Schema.Struct({
  userId: Schema.String,
  activityId: Schema.String,
})
export type CareTasksAttributes = typeof CareTasksAttributes.Type

// Optional APS alert to surface the activity on the lock screen at start
// or on significant updates (e.g. a new plant added to the pile).
export const LiveActivityAlert = Schema.Struct({
  title: Schema.String,
  body: Schema.String,
  sound: Schema.optional(Schema.Literal('default')),
})
export type LiveActivityAlert = typeof LiveActivityAlert.Type

// Tagged union of the three APNs Live Activity events.
// `to` is the APNs push token — either a push-to-start token (Start) or a
// per-activity update token (Update/End).
export const LiveActivityPushMessage = Schema.Union(
  // `alert` is required on Start: production iOS silently drops push-to-start
  // payloads without an alert (sandbox is permissive — that's why dev builds
  // worked but TestFlight didn't). Apple's stance is that any push-started
  // LA must surface a visible trigger to the user.
  [
    Schema.TaggedStruct('LiveActivityStart', {
      to: Schema.String,
      attributes: CareTasksAttributes,
      contentState: LiveActivityContentState,
      alert: LiveActivityAlert,
    }),
    Schema.TaggedStruct('LiveActivityUpdate', {
      to: Schema.String,
      contentState: LiveActivityContentState,
      alert: Schema.optional(LiveActivityAlert),
    }),
    Schema.TaggedStruct('LiveActivityEnd', {
      to: Schema.String,
      contentState: Schema.optional(LiveActivityContentState),
      dismissalPolicy: Schema.Literals(['immediate', 'default']),
    }),
  ]
)
export type LiveActivityPushMessage = typeof LiveActivityPushMessage.Type

export class PushSendError extends Data.TaggedError('PushSendError')<{
  message: string
  cause?: unknown
}> {}

export class PushConfigError extends Data.TaggedError('PushConfigError')<{
  message: string
}> {}

// Terminal token-invalidation error: the APNs provider determined the push
// token is permanently unusable (BadDeviceToken, Unregistered, etc.) and the
// caller should stop using it. For Live Activities this means marking the
// activity_push_tokens row as ended so the next send takes the start path.
export class PushTokenInvalidatedError extends Data.TaggedError(
  'PushTokenInvalidatedError'
)<{
  message: string
  reason: string
}> {}
