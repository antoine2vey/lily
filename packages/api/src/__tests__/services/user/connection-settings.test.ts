import { CurrentGrant, Grant } from '@lily/api/services/auth/middleware.types'
import {
  settingsReply,
  settingsWithinGrant,
} from '@lily/api/services/user/connection-settings'
import { ZoneName } from '@lily/shared'
import { failureOf } from '@lily/shared/testing'
import type { UserSettings, UserSettingsUpdateRequest } from '@lily/shared/user'
import { Effect, Exit } from 'effect'
import { HttpServerResponse } from 'effect/http'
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

const STORED: UserSettings = {
  name: 'fern_friend',
  firstName: 'Fern',
  lastName: null,
  email: 'fern@example.test',
  bio: 'Grows ferns',
  notifications: {
    careReminders: true,
    weeklyDigest: true,
    achievements: true,
    tips: true,
    productUpdates: false,
    ads: false,
    doNotDisturb: true,
    doNotDisturbStart: '21:00',
    doNotDisturbEnd: '08:00',
  },
  privacy: {
    publicProfile: false,
    shareGrowthData: false,
    personalizedTips: true,
  },
  timezone: ZoneName.make('Europe/Paris'),
  preferredNotificationTime: '08:30',
  language: 'en',
  temperatureUnit: 'celsius',
  weather: { enabled: true, latitude: 48.85, longitude: 2.35 },
  careLogsCount: 12,
}

const replied = async (grant: Grant, settings: UserSettingsUpdateRequest) => {
  const reply = await Effect.runPromise(
    settingsReply(settings, STORED).pipe(
      Effect.provideService(CurrentGrant, grant)
    )
  )
  if (!HttpServerResponse.isHttpServerResponse(reply)) {
    return { settings: reply }
  }
  expect(reply.body).toMatchObject({ contentType: 'application/json' })
  const bytes = reply.body._tag === 'Uint8Array' ? reply.body.body : undefined
  return {
    status: reply.status,
    body: JSON.parse(new TextDecoder().decode(bytes)),
  }
}

describe('settingsReply', () => {
  it('gives the app every setting', async () => {
    expect(await replied(Grant.App(), {})).toEqual({ settings: STORED })
  })

  it.each<[string, UserSettingsUpdateRequest, unknown]>([
    ['nothing for an empty request', {}, {}],
    [
      'the reminder time it set',
      { preferredNotificationTime: '09:00' },
      { preferredNotificationTime: '08:30' },
    ],
    [
      'the notification keys it set, as stored',
      { notifications: { careReminders: false, doNotDisturbEnd: '07:00' } },
      { notifications: { careReminders: true, doNotDisturbEnd: '08:00' } },
    ],
  ])('gives a connection %s', async (_, settings, body) => {
    expect(await replied(CONNECTION, settings)).toEqual({
      status: 200,
      body,
    })
  })

  it('answers a connection through the reminder reply schema, so a key outside it never reaches the body', async () => {
    expect(
      await replied(CONNECTION, {
        bio: 'Grows ferns',
        weather: { enabled: true },
        notifications: { careReminders: false, weeklyDigest: true },
      })
    ).toEqual({ status: 200, body: { notifications: { careReminders: true } } })
  })
})
