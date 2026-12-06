import type { IApiClient } from '@lily/mcp/api-client'
import type {
  SubscriptionInfo,
  TierConfig,
  UserProfile,
  UserSettings,
} from '@lily/shared'
import { ZoneName } from '@lily/shared'
import { Effect } from 'effect'

export const settings = (
  overrides: Partial<UserSettings> = {}
): UserSettings => ({
  name: null,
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

export const profile = (overrides: Partial<UserProfile> = {}): UserProfile => ({
  id: 'user-1',
  email: 'alex@example.test',
  name: null,
  firstName: 'Alex',
  lastName: null,
  username: 'alex',
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  role: 'user',
  status: 'active',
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

/** The three reads `get_account` makes, for a free account by default. */
export const accountApi = (
  overrides: {
    readonly settings?: UserSettings
    readonly profile?: UserProfile
    readonly tier?: TierConfig
  } = {}
): Partial<IApiClient> => ({
  getUserSettings: Effect.succeed(overrides.settings ?? settings()),
  getCurrentUser: Effect.succeed(overrides.profile ?? profile()),
  getSubscription: Effect.succeed(subscription(overrides.tier ?? FREE_TIER)),
})
