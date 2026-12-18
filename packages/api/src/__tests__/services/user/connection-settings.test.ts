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

describe('settingsWithinGrant', () => {
  it.each<[string, UserSettingsUpdateRequest]>([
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
  it.each<[string, UserSettingsUpdateRequest, unknown]>([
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
