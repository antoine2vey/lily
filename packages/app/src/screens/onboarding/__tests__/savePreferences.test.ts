import { UserSettings } from '@lily/shared'
import { Schema } from 'effect'
import { mockUserSettings } from '@/__tests__/fixtures'
import { ok, type SentRequest, stubApi } from '@/__tests__/utils/fake-api'
import { savePreferences } from '../OnboardingFlowScreen'

const encodeSettings = Schema.encodeSync(UserSettings)

const stubSettings = () =>
  stubApi(({ method, path }: SentRequest) =>
    method === 'PUT' && path === '/users/settings'
      ? ok(encodeSettings(mockUserSettings))
      : undefined
  )

const sentBodies = (sent: ReadonlyArray<SentRequest>) =>
  sent.map(({ method, path, body }) => ({ method, path, body }))

describe('savePreferences', () => {
  it('saves the picked reminder time as the preferred notification time', async () => {
    const api = stubSettings()

    await savePreferences({ preferredTime: 'evening' })

    expect(sentBodies(api.sent)).toEqual([
      {
        method: 'PUT',
        path: '/users/settings',
        body: { preferredNotificationTime: '19:00' },
      },
    ])
  })

  it('sends only the weather location when no time was picked', async () => {
    const api = stubSettings()

    await savePreferences({
      weatherEnabled: true,
      latitude: 48.85,
      longitude: 2.35,
    })

    expect(sentBodies(api.sent)).toEqual([
      {
        method: 'PUT',
        path: '/users/settings',
        body: { weather: { enabled: true, latitude: 48.85, longitude: 2.35 } },
      },
    ])
  })

  it('sends nothing when the user picked neither', async () => {
    const api = stubSettings()

    await savePreferences({ experienceLevel: 'beginner' })

    expect(api.sent).toEqual([])
  })
})
