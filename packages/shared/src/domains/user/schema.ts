import { Schema } from 'effect'

import { StoredZoneName, ZoneName } from '../common/date/zone-name'
import { TimeString } from '../notification/timezone'
import { VacationStatus } from '../vacation/schema'

export const UserRole = Schema.Literals(['user', 'admin'])
export const UserStatus = Schema.Literals([
  'active',
  'suspended',
  'banned',
  'pending_deletion',
])
export const LanguageCode = Schema.Literals(['en', 'fr'])
export const TemperatureUnit = Schema.Literals(['celsius', 'fahrenheit'])

export type UserRole = typeof UserRole.Type
export type UserStatus = typeof UserStatus.Type
export type LanguageCode = typeof LanguageCode.Type
export type TemperatureUnit = typeof TemperatureUnit.Type

export const User = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  name: Schema.NullOr(Schema.String),
  firstName: Schema.NullOr(Schema.String),
  lastName: Schema.NullOr(Schema.String),
  createdAt: Schema.DateFromString,
  updatedAt: Schema.DateFromString,
  emailVerified: Schema.Boolean,
  image: Schema.NullOr(Schema.String),
  bio: Schema.NullOr(Schema.String),
  careReminders: Schema.Boolean,
  weeklyDigest: Schema.Boolean,
  achievementNotifications: Schema.Boolean,
  tips: Schema.Boolean,
  productUpdates: Schema.Boolean,
  ads: Schema.Boolean,
  doNotDisturb: Schema.Boolean,
  doNotDisturbStart: Schema.NullOr(Schema.String),
  doNotDisturbEnd: Schema.NullOr(Schema.String),
  historyViewCount: Schema.Finite,
  role: UserRole,
  status: UserStatus,
  timezone: Schema.NullOr(StoredZoneName),
  preferredNotificationTime: Schema.NullOr(Schema.String),
  publicProfile: Schema.Boolean,
  shareGrowthData: Schema.Boolean,
  personalizedTips: Schema.Boolean,
  language: LanguageCode,
  weatherEnabled: Schema.Boolean,
  latitude: Schema.NullOr(Schema.Finite),
  longitude: Schema.NullOr(Schema.Finite),
  temperatureUnit: TemperatureUnit,
  deletedAt: Schema.NullOr(Schema.DateFromString),
  vacationStatus: VacationStatus,
  vacationStart: Schema.NullOr(Schema.DateFromString),
  vacationEnd: Schema.NullOr(Schema.DateFromString),
})

// User settings schemas - simplified to use existing user fields plus default notification settings
export const UserSettings = Schema.Struct({
  name: Schema.NullOr(Schema.String),
  firstName: Schema.NullOr(Schema.String),
  lastName: Schema.NullOr(Schema.String),
  email: Schema.String,
  image: Schema.optional(Schema.String),
  bio: Schema.optional(Schema.String), // Will default to empty string for now
  notifications: Schema.Struct({
    careReminders: Schema.Boolean,
    weeklyDigest: Schema.Boolean,
    achievements: Schema.Boolean,
    tips: Schema.Boolean,
    productUpdates: Schema.Boolean,
    ads: Schema.Boolean,
    doNotDisturb: Schema.Boolean,
    doNotDisturbStart: Schema.String,
    doNotDisturbEnd: Schema.String,
  }),
  privacy: Schema.Struct({
    publicProfile: Schema.Boolean,
    shareGrowthData: Schema.Boolean,
    personalizedTips: Schema.Boolean,
  }),
  timezone: Schema.NullOr(StoredZoneName),
  preferredNotificationTime: Schema.NullOr(Schema.String),
  language: LanguageCode,
  temperatureUnit: TemperatureUnit,
  weather: Schema.Struct({
    enabled: Schema.Boolean,
    latitude: Schema.NullOr(Schema.Finite),
    longitude: Schema.NullOr(Schema.Finite),
  }),
  // All-time count of care logs across the user's plants
  careLogsCount: Schema.Finite,
})

const notificationSettings = UserSettings.fields.notifications.fields

/**
 * What `PUT /users/settings` answers a connection: only the reminder
 * settings it sent, as stored. The app gets the whole `UserSettings`.
 */
export const ReminderSettingsReply = Schema.Struct({
  notifications: Schema.optionalKey(
    Schema.Struct({
      careReminders: Schema.optionalKey(notificationSettings.careReminders),
      doNotDisturb: Schema.optionalKey(notificationSettings.doNotDisturb),
      doNotDisturbStart: Schema.optionalKey(
        notificationSettings.doNotDisturbStart
      ),
      doNotDisturbEnd: Schema.optionalKey(notificationSettings.doNotDisturbEnd),
    })
  ),
  preferredNotificationTime: Schema.optionalKey(
    UserSettings.fields.preferredNotificationTime
  ),
})

export const UserSettingsUpdateRequest = Schema.Struct({
  name: Schema.optional(Schema.String),
  // Required to be a non-empty string when present (validated server-side).
  firstName: Schema.optional(Schema.String),
  // Fully optional. Set to null to clear, omit to leave unchanged.
  lastName: Schema.optional(Schema.NullOr(Schema.String)),
  bio: Schema.optional(Schema.String),
  notifications: Schema.optional(
    Schema.Struct({
      careReminders: Schema.optional(Schema.Boolean),
      weeklyDigest: Schema.optional(Schema.Boolean),
      achievements: Schema.optional(Schema.Boolean),
      tips: Schema.optional(Schema.Boolean),
      productUpdates: Schema.optional(Schema.Boolean),
      ads: Schema.optional(Schema.Boolean),
      doNotDisturb: Schema.optional(Schema.Boolean),
      doNotDisturbStart: Schema.optional(TimeString),
      doNotDisturbEnd: Schema.optional(TimeString),
    })
  ),
  privacy: Schema.optional(
    Schema.Struct({
      publicProfile: Schema.optional(Schema.Boolean),
      shareGrowthData: Schema.optional(Schema.Boolean),
      personalizedTips: Schema.optional(Schema.Boolean),
    })
  ),
  timezone: Schema.optional(ZoneName),
  preferredNotificationTime: Schema.optional(TimeString),
  language: Schema.optional(LanguageCode),
  temperatureUnit: Schema.optional(TemperatureUnit),
  weather: Schema.optional(
    Schema.Struct({
      enabled: Schema.optional(Schema.Boolean),
      latitude: Schema.optional(Schema.Finite),
      longitude: Schema.optional(Schema.Finite),
    })
  ),
})

export type User = typeof User.Type
export type UserSettings = typeof UserSettings.Type
export type UserSettingsUpdateRequest = typeof UserSettingsUpdateRequest.Type
export type ReminderSettingsReply = typeof ReminderSettingsReply.Type
