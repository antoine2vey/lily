import { UserSettings } from '@lily/shared'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { act, waitFor } from '@testing-library/react-native'
import { Result, Schema } from 'effect'
import { AppState, type AppStateStatus } from 'react-native'
import { mockUserSettings } from '@/__tests__/fixtures/users'
import { ok, type SentRequest, stubApi } from '@/__tests__/utils/fake-api'
import {
  afterApiRequest,
  createCacheTestQueryClient,
  renderQueryHook,
} from '@/__tests__/utils/query-helpers'
import { USER_SETTINGS_QUERY_KEY } from '@/utils/query-keys'
import { useFollowDeviceZone } from '../useFollowDeviceZone'

const ANN = '0b6e1a52-3c4d-4e5f-8a7b-9c0d1e2f3a4b'
const BEN = '7d2f4c61-8e9a-4b0c-9d1e-2f3a4b5c6d7e'

const encodeSettings = Schema.encodeSync(UserSettings)

const resolvedOptions = Intl.DateTimeFormat.prototype.resolvedOptions

const onDevice = (timeZone: string) => {
  jest
    .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    .mockImplementation(function (this: Intl.DateTimeFormat) {
      return { ...resolvedOptions.call(this), timeZone }
    })
}

const storage = (entries: Record<string, string> = {}) => {
  const stored = new Map(Object.entries(entries))
  jest
    .mocked(AsyncStorage.getItem)
    .mockImplementation(async (key) => stored.get(key) ?? null)
  jest.mocked(AsyncStorage.setItem).mockImplementation(async (key, value) => {
    stored.set(key, value)
  })
  return stored
}

const settingsApi = (status = 200) =>
  stubApi(({ method, path, body }: SentRequest) =>
    method === 'PUT' && path === '/users/settings'
      ? status === 200
        ? ok(encodeSettings({ ...mockUserSettings, ...(body as object) }))
        : { status }
      : undefined
  )

const zonesSent = (sent: ReadonlyArray<SentRequest>) =>
  sent.map(({ body }) => (body as { timezone: string }).timezone)

const listenToAppState = () => {
  const listeners: Array<(state: AppStateStatus) => void> = []
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((
    _type: string,
    listener: (state: AppStateStatus) => void
  ) => {
    listeners.push(listener)
    return { remove: jest.fn() }
  }) as typeof AppState.addEventListener)
  return async (...states: ReadonlyArray<AppStateStatus>) => {
    await act(async () => {
      for (const state of states) listeners.at(-1)?.(state)
    })
  }
}

const settle = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 50)))

describe('useFollowDeviceZone', () => {
  beforeEach(() => {
    jest.restoreAllMocks()
  })

  it('moves the account to the device zone when a session opens in a new zone', async () => {
    onDevice('America/New_York')
    const stored = storage({ [`@lily/reported_zone/${ANN}`]: 'Europe/Paris' })
    const api = settingsApi()

    renderQueryHook(() => useFollowDeviceZone(ANN))

    await waitFor(
      () =>
        expect(stored.get(`@lily/reported_zone/${ANN}`)).toBe(
          'America/New_York'
        ),
      afterApiRequest
    )
    expect(zonesSent(api.sent)).toEqual(['America/New_York'])
  })

  it('refreshes the cached settings once the account zone moved', async () => {
    onDevice('America/New_York')
    storage({ [`@lily/reported_zone/${ANN}`]: 'Europe/Paris' })
    settingsApi()
    const queryClient = createCacheTestQueryClient()
    queryClient.setQueryData(
      USER_SETTINGS_QUERY_KEY,
      Result.succeed(mockUserSettings)
    )

    renderQueryHook(() => useFollowDeviceZone(ANN), { queryClient })

    await waitFor(
      () =>
        expect(
          queryClient.getQueryState(USER_SETTINGS_QUERY_KEY)?.isInvalidated
        ).toBe(true),
      afterApiRequest
    )
  })

  it('moves the account when the app returns to the foreground in a new zone', async () => {
    onDevice('Europe/Paris')
    const stored = storage({ [`@lily/reported_zone/${ANN}`]: 'Europe/Paris' })
    const api = settingsApi()
    const appBecomes = listenToAppState()
    renderQueryHook(() => useFollowDeviceZone(ANN))
    await settle()

    await appBecomes('background')
    onDevice('Asia/Tokyo')
    await appBecomes('active')

    await waitFor(
      () => expect(stored.get(`@lily/reported_zone/${ANN}`)).toBe('Asia/Tokyo'),
      afterApiRequest
    )
    expect(zonesSent(api.sent)).toEqual(['Asia/Tokyo'])
  })

  it('leaves a zone picked in the settings alone while the device stays put', async () => {
    onDevice('Europe/Paris')
    storage({ [`@lily/reported_zone/${ANN}`]: 'Europe/Paris' })
    const api = settingsApi()
    const appBecomes = listenToAppState()

    renderQueryHook(() => useFollowDeviceZone(ANN))
    await appBecomes('background', 'active')
    await settle()

    expect(api.sent).toEqual([])
  })

  it('reports the device zone for an account this device has not reported yet', async () => {
    onDevice('Europe/Paris')
    storage({ [`@lily/reported_zone/${ANN}`]: 'Europe/Paris' })
    const api = settingsApi()

    renderQueryHook(() => useFollowDeviceZone(BEN))

    await waitFor(
      () => expect(zonesSent(api.sent)).toEqual(['Europe/Paris']),
      afterApiRequest
    )
  })

  it('reports nothing while signed out', async () => {
    onDevice('America/New_York')
    storage()
    const api = settingsApi()
    const appBecomes = listenToAppState()

    renderQueryHook(() => useFollowDeviceZone(undefined))
    await appBecomes('background', 'active')
    await settle()

    expect(api.sent).toEqual([])
  })

  it('reports nothing when the device zone is unknown', async () => {
    onDevice('Mars/Olympus_Mons')
    storage()
    const api = settingsApi()

    renderQueryHook(() => useFollowDeviceZone(ANN))
    await settle()

    expect(api.sent).toEqual([])
  })

  it('stays quiet when the api refuses, and reports again on the next foreground', async () => {
    onDevice('America/New_York')
    const stored = storage({ [`@lily/reported_zone/${ANN}`]: 'Europe/Paris' })
    const api = settingsApi(404)
    const appBecomes = listenToAppState()
    renderQueryHook(() => useFollowDeviceZone(ANN))
    await waitFor(() => expect(api.sent).toHaveLength(1), afterApiRequest)
    await settle()

    await appBecomes('background', 'active')

    await waitFor(() => expect(api.sent).toHaveLength(2), afterApiRequest)
    expect(stored.get(`@lily/reported_zone/${ANN}`)).toBe('Europe/Paris')
  })
})
