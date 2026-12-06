import type { IApiClient } from '@lily/mcp/api-client'
import type { SubscriptionInfo, TierConfig, UserSettings } from '@lily/shared'
import { ZoneName } from '@lily/shared'
import { Effect } from 'effect'

export const settings = (
  overrides: Partial<UserSettings> = {}
): UserSettings => ({
  name: 'alex_m',
  firstName: 'Alex',
  lastName: null,
  email: 'alex@example.test',
  notifications: {
    careReminders: true,
    weeklyDigest: true,
    achievements: true,
    tips: true,
    productUpdates: false,
    ads: false,
    doNotDisturb: false,
    doNotDisturbStart: '22:00',
    doNotDisturbEnd: '08:00',
  },
  privacy: {
    publicProfile: false,
    shareGrowthData: false,
    personalizedTips: true,
  },
  timezone: ZoneName.make('Europe/Paris'),
  preferredNotificationTime: '09:00',
  language: 'en',
  temperatureUnit: 'celsius',
  weather: { enabled: false, latitude: null, longitude: null },
  careLogsCount: 12,
  ...overrides,
})

export const FREE_TIER: TierConfig = {
  tier: 'free',
  name: 'Free',
  priceMonthly: 0,
  maxPlants: 5,
  maxAiChatsMonthly: 10,
  maxCardScansMonthly: 5,
  maxPlantIdentifiesMonthly: 3,
}

export const PAID_TIER: TierConfig = {
  tier: 'paid',
  name: 'Premium',
  priceMonthly: 299,
  maxPlants: null,
  maxAiChatsMonthly: null,
  maxCardScansMonthly: null,
  maxPlantIdentifiesMonthly: null,
}

export const subscription = (tierConfig: TierConfig): SubscriptionInfo => ({
  subscription: null,
  usage: null,
  tierConfig,
})

/** The two reads `get_account` makes, for a free account by default. */
export const accountApi = (
  overrides: {
    readonly settings?: UserSettings
    readonly tier?: TierConfig
  } = {}
): Partial<IApiClient> => ({
  getUserSettings: Effect.succeed(overrides.settings ?? settings()),
  getSubscription: Effect.succeed(subscription(overrides.tier ?? FREE_TIER)),
})
