import { CurrentGrant, Grant } from '@lily/api/services/auth/middleware.types'
import { settingsWithinGrant } from '@lily/api/services/user/connection-settings'
import { ZoneName } from '@lily/shared'
import { failureOf } from '@lily/shared/testing'
import type { UserSettingsUpdateRequest } from '@lily/shared/user'
import { Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

const CONNECTION = Grant.Connection({ scopes: new Set(['account:write']) })

const checked = (grant: Grant, settings: UserSettingsUpdateRequest) =>
  Effect.runPromiseExit(
    settingsWithinGrant(settings).pipe(
      Effect.provideService(CurrentGrant, grant)
    )
  )

const EVERY_SETTING: UserSettingsUpdateRequest = {
  name: 'fern_friend',
  firstName: 'Fern',
  lastName: null,
  bio: 'Grows ferns',
  notifications: {
    careReminders: false,
    weeklyDigest: false,
    achievements: false,
    tips: false,
    productUpdates: true,
    ads: true,
    doNotDisturb: true,
    doNotDisturbStart: '21:00',
    doNotDisturbEnd: '08:00',
  },
  privacy: {
    publicProfile: true,
    shareGrowthData: true,
    personalizedTips: false,
  },
  timezone: ZoneName.make('Europe/Paris'),
  preferredNotificationTime: '08:30',
  language: 'fr',
  temperatureUnit: 'fahrenheit',
  weather: { enabled: true, latitude: 48.85, longitude: 2.35 },
}

describe('settingsWithinGrant', () => {
  it('lets the app set every setting', async () => {
    const exit = await checked(Grant.App(), EVERY_SETTING)

    expect(exit).toEqual(Exit.succeed(EVERY_SETTING))
  })

  it.each<[string, UserSettingsUpdateRequest]>([
    ['care reminders', { notifications: { careReminders: false } }],
    ['do not disturb', { notifications: { doNotDisturb: true } }],
    [
      'the do not disturb hours',
      {
        notifications: { doNotDisturbStart: '21:00', doNotDisturbEnd: '08:00' },
      },
    ],
    ['the reminder time', { preferredNotificationTime: '08:30' }],
    ['nothing', {}],
    ['no notification setting', { notifications: {} }],
  ])('lets a connection set %s', async (_, settings) => {
    const exit = await checked(CONNECTION, settings)

    expect(exit).toEqual(Exit.succeed(settings))
  })

  it.each<[string, UserSettingsUpdateRequest]>([
    ['name', { name: 'fern_friend' }],
    ['firstName', { firstName: 'Fern' }],
    ['lastName', { lastName: null }],
    ['bio', { bio: 'Grows ferns' }],
    ['notifications.weeklyDigest', { notifications: { weeklyDigest: false } }],
    ['notifications.achievements', { notifications: { achievements: false } }],
    ['notifications.tips', { notifications: { tips: false } }],
    [
      'notifications.productUpdates',
      { notifications: { productUpdates: true } },
    ],
    ['notifications.ads', { notifications: { ads: true } }],
    ['privacy.publicProfile', { privacy: { publicProfile: true } }],
    ['privacy.shareGrowthData', { privacy: { shareGrowthData: true } }],
    ['privacy.personalizedTips', { privacy: { personalizedTips: false } }],
    ['timezone', { timezone: ZoneName.make('Europe/Paris') }],
    ['language', { language: 'fr' }],
    ['temperatureUnit', { temperatureUnit: 'fahrenheit' }],
    ['weather.enabled', { weather: { enabled: true } }],
    ['weather.latitude', { weather: { latitude: 48.85 } }],
    ['weather.longitude', { weather: { longitude: 2.35 } }],
  ])('refuses a connection that sets %s', async (key, settings) => {
    const exit = await checked(CONNECTION, settings)

    expect(failureOf(exit)).toMatchObject({
      _tag: 'InsufficientScopeError',
      message: `A connected client cannot change ${key}`,
      required: 'app-only',
    })
  })

  it('names each refused key of a request that also sets reminder settings', async () => {
    const exit = await checked(CONNECTION, {
      notifications: { careReminders: false, ads: true },
      privacy: { publicProfile: true },
      preferredNotificationTime: '08:30',
    })

    expect(failureOf(exit)).toMatchObject({
      _tag: 'InsufficientScopeError',
      message:
        'A connected client cannot change notifications.ads, privacy.publicProfile',
    })
  })
})
