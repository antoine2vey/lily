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
import * as client from '@/utils/client'
import { USER_SETTINGS_QUERY_KEY } from '@/utils/query-keys'
import { useFollowDeviceZone } from '../useFollowDeviceZone'

const ANN = '0b6e1a52-3c4d-4e5f-8a7b-9c0d1e2f3a4b'
const BEN = '7d2f4c61-8e9a-4b0c-9d1e-2f3a4b5c6d7e'
const keyOf = (userId: string) => `@lily/reported_zone/${userId}`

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
  jest.mocked(AsyncStorage.removeItem).mockImplementation(async (key) => {
    stored.delete(key)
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
  const listeners = new Set<(state: AppStateStatus) => void>()
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((
    _type: string,
    listener: (state: AppStateStatus) => void
  ) => {
    listeners.add(listener)
    return { remove: () => listeners.delete(listener) }
  }) as typeof AppState.addEventListener)
  return {
    listeners,
    becomes: async (...states: ReadonlyArray<AppStateStatus>) => {
      await act(async () => {
        for (const state of states) {
          for (const listener of [...listeners]) listener(state)
        }
      })
    },
  }
}

const heldReplies = () => {
  const runApiEffect = client.runApiEffect
  const waiting: Array<() => void> = []
  let held = true
  const heldUntilRelease: typeof runApiEffect = async (
    section,
    method,
    params,
    retryCount
  ) => {
    const reply = await runApiEffect(section, method, params, retryCount)
    if (held) await new Promise<void>((resolve) => waiting.push(resolve))
    return reply
  }
  jest.spyOn(client, 'runApiEffect').mockImplementation(heldUntilRelease)
  return {
    release: async () => {
      held = false
      await act(async () => {
        for (const resolve of waiting.splice(0)) resolve()
      })
    },
  }
}

// The server keeps the zone of the last PUT that reached it, and refuses
// every PUT while it is down.
const account = (zone: string) => {
  const server = { zone, down: false }
  stubApi(({ method, path, body }: SentRequest) => {
    if (method !== 'PUT' || path !== '/users/settings') return undefined
    if (server.down) return { status: 503 }
    server.zone = (body as { timezone: string }).timezone
    return ok(encodeSettings({ ...mockUserSettings, ...(body as object) }))
  })
  return server
}

const gate = () => {
  let open = () => {}
  const promise = new Promise<void>((resolve) => {
    open = resolve
  })
  return { promise, open }
}

// A request first lands on the server, then its reply reaches the phone. The
// test triggers each half, so a reply can be late, lost or overtaken.
const onTheWire = () => {
  const runApiEffect = client.runApiEffect
  const requests: Array<{
    readonly land: () => void
    readonly answer: () => void
  }> = []
  const twoLegs: typeof runApiEffect = async (
    section,
    method,
    params,
    retryCount
  ) => {
    const landed = gate()
    const answered = gate()
    requests.push({ land: landed.open, answer: answered.open })
    await landed.promise
    const reply = await runApiEffect(section, method, params, retryCount)
    await answered.promise
    return reply
  }
  jest.spyOn(client, 'runApiEffect').mockImplementation(twoLegs)
  const step = async (run: (() => void) | undefined) => {
    await act(async () => {
      run?.()
      await new Promise((resolve) => setTimeout(resolve, 100))
    })
  }
  const land = (index: number) => step(requests[index]?.land)
  const answer = (index: number) => step(requests[index]?.answer)
  const deliver = async (index: number) => {
    await land(index)
    await answer(index)
  }
  return {
    requests,
    land,
    answer,
    deliver,
    deliverFrom: async (from: number) => {
      for (let index = from; index < requests.length; index++) {
        await deliver(index)
      }
    },
  }
}

// Runs every pending timer of a second or more at once, as if the phone had
// waited that long. Shorter ones, which the api client and Effect's scheduler
// use, keep running on the real clock.
const holdLongTimers = () => {
  const realSetTimeout = global.setTimeout
  const held: Array<() => void> = []
  jest.spyOn(global, 'setTimeout').mockImplementation(((
    run: () => void,
    delay = 0
  ) => {
    if (delay < 1000) return realSetTimeout(run, delay)
    held.push(run)
    return -1
  }) as typeof setTimeout)
  return {
    aLongWait: async () => {
      await act(async () => {
        for (const run of held.splice(0)) run()
      })
    },
  }
}

// The device stays put. The app becomes active three more times, and every
// request sent from then on lands and is answered at once.
const threeMoreActivations = async (
  app: ReturnType<typeof listenToAppState>,
  wire: ReturnType<typeof onTheWire>
) => {
  for (let round = 0; round < 3; round++) {
    const before = wire.requests.length
    await app.becomes('background', 'active')
    await settle()
    await wire.deliverFrom(before)
  }
}

const renderSession = (userId: string | undefined) =>
  renderQueryHook(
    ({ userId }: { userId: string | undefined }) => useFollowDeviceZone(userId),
    { initialProps: { userId } }
  )

const settle = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 50)))

describe('useFollowDeviceZone', () => {
  beforeEach(() => {
    jest.restoreAllMocks()
  })

  it('moves the account to the device zone when a session opens in a new zone', async () => {
    onDevice('America/New_York')
    const stored = storage({ [keyOf(ANN)]: 'Europe/Paris' })
    const api = settingsApi()

    renderQueryHook(() => useFollowDeviceZone(ANN))

    await waitFor(
      () => expect(stored.get(keyOf(ANN))).toBe('America/New_York'),
      afterApiRequest
    )
    expect(zonesSent(api.sent)).toEqual(['America/New_York'])
  })

  it('refreshes the cached settings once the account zone moved', async () => {
    onDevice('America/New_York')
    storage({ [keyOf(ANN)]: 'Europe/Paris' })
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
    const stored = storage({ [keyOf(ANN)]: 'Europe/Paris' })
    const api = settingsApi()
    const app = listenToAppState()
    renderQueryHook(() => useFollowDeviceZone(ANN))
    await settle()

    await app.becomes('background')
    onDevice('Asia/Tokyo')
    await app.becomes('active')

    await waitFor(
      () => expect(stored.get(keyOf(ANN))).toBe('Asia/Tokyo'),
      afterApiRequest
    )
    expect(zonesSent(api.sent)).toEqual(['Asia/Tokyo'])
  })

  it('leaves a zone picked in the settings alone while the device stays put', async () => {
    onDevice('Europe/Paris')
    storage({ [keyOf(ANN)]: 'Europe/Paris' })
    const api = settingsApi()
    const app = listenToAppState()

    renderQueryHook(() => useFollowDeviceZone(ANN))
    await app.becomes('background', 'active')
    await settle()

    expect(api.sent).toEqual([])
  })

  it('reports the device zone for an account this device has not reported yet', async () => {
    onDevice('Europe/Paris')
    storage({ [keyOf(ANN)]: 'Europe/Paris' })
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
    const app = listenToAppState()

    renderQueryHook(() => useFollowDeviceZone(undefined))
    await app.becomes('background', 'active')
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
    const stored = storage({ [keyOf(ANN)]: 'Europe/Paris' })
    const api = settingsApi(404)
    const app = listenToAppState()
    renderQueryHook(() => useFollowDeviceZone(ANN))
    await waitFor(() => expect(api.sent).toHaveLength(1), afterApiRequest)
    await settle()

    await app.becomes('background', 'active')

    await waitFor(() => expect(api.sent).toHaveLength(2), afterApiRequest)
    expect(stored.has(keyOf(ANN))).toBe(false)
  })

  it('reports once the session opens after the layout mounted signed out', async () => {
    onDevice('America/New_York')
    const stored = storage({ [keyOf(ANN)]: 'Europe/Paris' })
    const api = settingsApi()
    const { rerender } = renderSession(undefined)
    await settle()

    rerender({ userId: ANN })

    await waitFor(
      () => expect(stored.get(keyOf(ANN))).toBe('America/New_York'),
      afterApiRequest
    )
    expect(zonesSent(api.sent)).toEqual(['America/New_York'])
  })

  it('reports for the next account that signs in on the same phone, and stops listening once signed out', async () => {
    onDevice('Europe/Paris')
    const stored = storage({ [keyOf(ANN)]: 'Europe/Paris' })
    const api = settingsApi()
    const app = listenToAppState()
    const { rerender } = renderSession(ANN)
    await settle()

    rerender({ userId: undefined })
    rerender({ userId: BEN })
    await waitFor(
      () => expect(stored.get(keyOf(BEN))).toBe('Europe/Paris'),
      afterApiRequest
    )
    rerender({ userId: undefined })
    onDevice('Asia/Tokyo')
    await app.becomes('background', 'active')
    await settle()

    expect(app.listeners.size).toBe(0)
    expect(zonesSent(api.sent)).toEqual(['Europe/Paris'])
    expect(stored.get(keyOf(ANN))).toBe('Europe/Paris')
  })

  it('ends on the device zone when the app becomes active while the launch report is in flight', async () => {
    onDevice('America/New_York')
    const stored = storage({ [keyOf(ANN)]: 'Europe/Paris' })
    const server = account('Europe/Paris')
    const app = listenToAppState()
    const replies = heldReplies()
    renderQueryHook(() => useFollowDeviceZone(ANN))
    await waitFor(
      () => expect(server.zone).toBe('America/New_York'),
      afterApiRequest
    )

    await app.becomes('inactive', 'active')
    await replies.release()

    await waitFor(
      () => expect(stored.get(keyOf(ANN))).toBe('America/New_York'),
      afterApiRequest
    )
    expect(server.zone).toBe('America/New_York')
  })

  it('sends a zone that changed during a request without waiting for another foreground', async () => {
    onDevice('America/New_York')
    const stored = storage({ [keyOf(ANN)]: 'Europe/Paris' })
    const api = settingsApi()
    const app = listenToAppState()
    const replies = heldReplies()
    renderQueryHook(() => useFollowDeviceZone(ANN))
    await waitFor(() => expect(api.sent).toHaveLength(1), afterApiRequest)

    onDevice('Asia/Tokyo')
    await app.becomes('inactive', 'active')
    await replies.release()

    await waitFor(
      () => expect(stored.get(keyOf(ANN))).toBe('Asia/Tokyo'),
      afterApiRequest
    )
    expect(zonesSent(api.sent)).toEqual(['America/New_York', 'Asia/Tokyo'])
  })

  it('sends from a later activation in another zone while an earlier request never answers', async () => {
    onDevice('America/New_York')
    storage({ [keyOf(ANN)]: 'Europe/Paris' })
    const api = settingsApi()
    const app = listenToAppState()
    heldReplies()
    renderQueryHook(() => useFollowDeviceZone(ANN))
    await waitFor(() => expect(api.sent).toHaveLength(1), afterApiRequest)

    onDevice('Asia/Tokyo')
    await app.becomes('background', 'active')

    await waitFor(
      () =>
        expect(zonesSent(api.sent)).toEqual(['America/New_York', 'Asia/Tokyo']),
      afterApiRequest
    )
  })

  it('ends on the device zone when an older request reaches the server last', async () => {
    onDevice('America/New_York')
    const stored = storage({ [keyOf(ANN)]: 'Europe/Paris' })
    const server = account('Europe/Paris')
    const app = listenToAppState()
    const wire = onTheWire()
    renderQueryHook(() => useFollowDeviceZone(ANN))
    await waitFor(() => expect(wire.requests).toHaveLength(1))
    onDevice('Asia/Tokyo')
    await app.becomes('inactive', 'active')
    await waitFor(() => expect(wire.requests).toHaveLength(2))

    await wire.deliver(1)
    await wire.deliver(0)
    await app.becomes('background', 'active')
    await settle()
    await wire.deliverFrom(2)

    await waitFor(
      () =>
        expect({
          record: stored.get(keyOf(ANN)),
          account: server.zone,
        }).toEqual({ record: 'Asia/Tokyo', account: 'Asia/Tokyo' }),
      afterApiRequest
    )
  })

  it('ends on the device zone after a trip there and back when the middle request lands last', async () => {
    onDevice('America/New_York')
    const stored = storage({ [keyOf(ANN)]: 'Europe/Paris' })
    const server = account('Europe/Paris')
    const app = listenToAppState()
    const wire = onTheWire()
    renderQueryHook(() => useFollowDeviceZone(ANN))
    await waitFor(() => expect(wire.requests).toHaveLength(1))
    onDevice('Asia/Tokyo')
    await app.becomes('inactive', 'active')
    await waitFor(() => expect(wire.requests).toHaveLength(2))
    onDevice('America/New_York')
    await app.becomes('inactive', 'active')
    await waitFor(() => expect(wire.requests).toHaveLength(3))

    await wire.deliver(0)
    await wire.deliver(2)
    await wire.deliver(1)
    await app.becomes('background', 'active')
    await settle()
    await wire.deliverFrom(3)

    await waitFor(
      () =>
        expect({
          record: stored.get(keyOf(ANN)),
          account: server.zone,
        }).toEqual({ record: 'America/New_York', account: 'America/New_York' }),
      afterApiRequest
    )
  })

  it('ends on the device zone when an older request lands last and its reply comes after a long wait', async () => {
    const clock = holdLongTimers()
    onDevice('America/New_York')
    const stored = storage({ [keyOf(ANN)]: 'Europe/Paris' })
    const server = account('Europe/Paris')
    const app = listenToAppState()
    const wire = onTheWire()
    renderQueryHook(() => useFollowDeviceZone(ANN))
    await waitFor(() => expect(wire.requests).toHaveLength(1))
    onDevice('Asia/Tokyo')
    await app.becomes('inactive', 'active')
    await waitFor(() => expect(wire.requests).toHaveLength(2))

    await wire.deliver(1)
    await clock.aLongWait()
    await wire.deliver(0)
    await threeMoreActivations(app, wire)

    expect({ record: stored.get(keyOf(ANN)), account: server.zone }).toEqual({
      record: 'Asia/Tokyo',
      account: 'Asia/Tokyo',
    })
  })

  it('ends on the device zone when a request landed, its reply never came, and the device went back', async () => {
    onDevice('America/New_York')
    const stored = storage({ [keyOf(ANN)]: 'Europe/Paris' })
    const server = account('Europe/Paris')
    const app = listenToAppState()
    const wire = onTheWire()
    renderQueryHook(() => useFollowDeviceZone(ANN))
    await waitFor(() => expect(wire.requests).toHaveLength(1))

    await wire.land(0)
    onDevice('Europe/Paris')
    await threeMoreActivations(app, wire)

    expect({ record: stored.get(keyOf(ANN)), account: server.zone }).toEqual({
      record: 'Europe/Paris',
      account: 'Europe/Paris',
    })
  })

  it('ends on the device zone when a reply came after a long wait and the device went back', async () => {
    const clock = holdLongTimers()
    onDevice('America/New_York')
    const stored = storage({ [keyOf(ANN)]: 'Europe/Paris' })
    const server = account('Europe/Paris')
    const app = listenToAppState()
    const wire = onTheWire()
    renderQueryHook(() => useFollowDeviceZone(ANN))
    await waitFor(() => expect(wire.requests).toHaveLength(1))

    await wire.land(0)
    await clock.aLongWait()
    await wire.answer(0)
    onDevice('Europe/Paris')
    await threeMoreActivations(app, wire)

    expect({ record: stored.get(keyOf(ANN)), account: server.zone }).toEqual({
      record: 'Europe/Paris',
      account: 'Europe/Paris',
    })
  })

  it('ends on the device zone when the app died after a request landed and opens again where the record says', async () => {
    onDevice('America/New_York')
    const stored = storage({ [keyOf(ANN)]: 'Europe/Paris' })
    const server = account('Europe/Paris')
    const app = listenToAppState()
    const wire = onTheWire()
    const killed = renderQueryHook(() => useFollowDeviceZone(ANN))
    await waitFor(() => expect(wire.requests).toHaveLength(1))

    await wire.land(0)
    killed.unmount()
    onDevice('Europe/Paris')
    renderQueryHook(() => useFollowDeviceZone(ANN))
    await settle()
    await wire.deliverFrom(1)
    await threeMoreActivations(app, wire)

    expect({ record: stored.get(keyOf(ANN)), account: server.zone }).toEqual({
      record: 'Europe/Paris',
      account: 'Europe/Paris',
    })
  })

  it('ends on the device zone when the replies come back reversed and the device returns to the first zone', async () => {
    onDevice('America/New_York')
    const stored = storage({ [keyOf(ANN)]: 'Europe/Paris' })
    const server = account('Europe/Paris')
    const app = listenToAppState()
    const wire = onTheWire()
    renderQueryHook(() => useFollowDeviceZone(ANN))
    await waitFor(() => expect(wire.requests).toHaveLength(1))
    onDevice('Asia/Tokyo')
    await app.becomes('inactive', 'active')
    await waitFor(() => expect(wire.requests).toHaveLength(2))

    await wire.land(0)
    await wire.land(1)
    await wire.answer(1)
    await wire.answer(0)
    onDevice('America/New_York')
    await threeMoreActivations(app, wire)

    expect({ record: stored.get(keyOf(ANN)), account: server.zone }).toEqual({
      record: 'America/New_York',
      account: 'America/New_York',
    })
  })

  it('ends on the device zone when an earlier reply comes after the next request was sent, the next reply is lost, and the device returns', async () => {
    onDevice('America/New_York')
    const stored = storage({ [keyOf(ANN)]: 'Europe/Paris' })
    const server = account('Europe/Paris')
    const app = listenToAppState()
    const wire = onTheWire()
    renderQueryHook(() => useFollowDeviceZone(ANN))
    await waitFor(() => expect(wire.requests).toHaveLength(1))
    await wire.land(0)
    onDevice('Asia/Tokyo')
    await app.becomes('inactive', 'active')
    await waitFor(() => expect(wire.requests).toHaveLength(2))

    await wire.answer(0)
    await wire.land(1)
    onDevice('America/New_York')
    await threeMoreActivations(app, wire)

    expect({ record: stored.get(keyOf(ANN)), account: server.zone }).toEqual({
      record: 'America/New_York',
      account: 'America/New_York',
    })
  })

  it('ends on the device zone when the send on the way back fails before the first reply comes', async () => {
    onDevice('America/New_York')
    const stored = storage({ [keyOf(ANN)]: 'Europe/Paris' })
    const server = account('Europe/Paris')
    const app = listenToAppState()
    const wire = onTheWire()
    renderQueryHook(() => useFollowDeviceZone(ANN))
    await waitFor(() => expect(wire.requests).toHaveLength(1))
    await wire.land(0)
    onDevice('Asia/Tokyo')
    await app.becomes('inactive', 'active')
    await waitFor(() => expect(wire.requests).toHaveLength(2))
    await wire.deliver(1)
    onDevice('America/New_York')
    await app.becomes('inactive', 'active')
    await waitFor(() => expect(wire.requests).toHaveLength(3))

    server.down = true
    await wire.deliver(2)
    server.down = false
    await wire.answer(0)
    await threeMoreActivations(app, wire)

    expect({ record: stored.get(keyOf(ANN)), account: server.zone }).toEqual({
      record: 'America/New_York',
      account: 'America/New_York',
    })
  })

  it('sends nothing while the record cannot be cleared', async () => {
    onDevice('America/New_York')
    storage({ [keyOf(ANN)]: 'Europe/Paris' })
    const api = settingsApi()
    const app = listenToAppState()
    jest.mocked(AsyncStorage.removeItem).mockRejectedValue(new Error('disk'))

    renderQueryHook(() => useFollowDeviceZone(ANN))
    await settle()
    await app.becomes('background', 'active')
    await settle()

    expect(api.sent).toEqual([])
  })
})
