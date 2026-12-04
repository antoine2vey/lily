import { CareTasksResponse } from '@lily/shared'
import { waitFor } from '@testing-library/react-native'
import { Schema } from 'effect'
import { AppState, type AppStateStatus } from 'react-native'
import {
  mockCareTask,
  mockCareTasksResponse,
} from '@/__tests__/fixtures/care-tasks'
import {
  ok,
  type Reply,
  type SentRequest,
  stubApi,
} from '@/__tests__/utils/fake-api'
import { reconcileLiveActivityTokens } from '@/utils/notifications'
import {
  type ActiveActivity,
  type ActivityState,
  endActivity,
  listActiveActivities,
} from '../../../modules/expo-live-activity-lily/src'

jest.mock('../../../modules/expo-live-activity-lily/src', () => ({
  endActivity: jest.fn(),
  isPushToStartSupported: jest.fn(() => false),
  listActiveActivities: jest.fn(),
  requestPushToStartToken: jest.fn(),
  subscribeToActivityTokens: jest.fn(),
  subscribeToPushToStartTokenUpdates: jest.fn(),
}))

const DEVICE = '5c1f0d4e-2a3b-4c5d-8e6f-7a8b9c0d1e2f'

const card = (
  activityId: string,
  state: ActivityState = 'active'
): ActiveActivity => ({
  activityId,
  startId: `start-of-${activityId}`,
  pushToken: `token-of-${activityId}`,
  state,
})

const launchState = AppState.currentState

const appIs = (state: AppStateStatus) => {
  AppState.currentState = state
}

const warnings = () => jest.spyOn(console, 'warn').mockImplementation(() => {})

beforeEach(() => {
  appIs('active')
})

afterEach(() => {
  AppState.currentState = launchState
  jest.mocked(console.warn).mockRestore?.()
})

const deviceShows = (...cards: ReadonlyArray<ActiveActivity>) => {
  jest.mocked(listActiveActivities).mockResolvedValue([...cards])
  jest.mocked(endActivity).mockResolvedValue(undefined)
}

const encodeTasks = Schema.encodeSync(CareTasksResponse)

const posted = (body: unknown) => ({
  id: 'a3f1c2d4-5b6e-4f70-8a91-b2c3d4e5f607',
  userId: '0b6e1a52-3c4d-4e5f-8a7b-9c0d1e2f3a4b',
  kind: 'update',
  status: 'active',
  startedAt: '2026-12-04T05:33:20.000Z',
  endsAt: null,
  lastConfirmedAt: null,
  lastFailedAt: null,
  lastStartSentAt: null,
  startActivityId: null,
  startConfirmedAt: null,
  updatedAt: '2026-12-04T05:33:20.000Z',
  ...(body as { activityId: string; deviceTokenId: string }),
  token: (body as { updateToken: string }).updateToken,
})

interface Server {
  readonly held: (request: SentRequest) => { status: number; body?: unknown }
  readonly due: boolean
  readonly end?: () => { status: number; body?: unknown }
  readonly leaveTokenPostsUnanswered?: true
  readonly refuseTokenOf?: (activityId: string) => Reply | undefined
}

const server = ({
  held,
  due,
  end,
  leaveTokenPostsUnanswered,
  refuseTokenOf,
}: Server) =>
  stubApi((request) => {
    const { method, path, body } = request
    if (method === 'GET' && path === '/activity-push-tokens/active') {
      return held(request)
    }
    if (method === 'GET' && path === '/care-tasks') {
      return ok(
        encodeTasks(
          mockCareTasksResponse({ today: due ? [mockCareTask('1')] : [] })
        )
      )
    }
    if (method === 'POST' && path === '/activity-push-tokens') {
      if (leaveTokenPostsUnanswered) return undefined
      return (
        refuseTokenOf?.((body as { activityId: string }).activityId) ?? {
          status: 201,
          body: posted(body),
        }
      )
    }
    if (method === 'PUT' && path.endsWith('/end')) {
      return end === undefined ? ok({ message: 'ended' }) : end()
    }
    return undefined
  })

const holding =
  (...activityIds: ReadonlyArray<string>) =>
  () =>
    ok({ activityIds })

const reportedEnded = (sent: ReadonlyArray<SentRequest>) =>
  sent.flatMap(({ method, path }) => {
    const [, activityId] =
      method === 'PUT'
        ? (/^\/activity-push-tokens\/(.+)\/end$/.exec(path) ?? [])
        : []
    return activityId === undefined ? [] : [activityId]
  })

const tokensPosted = (sent: ReadonlyArray<SentRequest>) =>
  sent.flatMap(({ method, path, body }) =>
    method === 'POST' && path === '/activity-push-tokens'
      ? [(body as { activityId: string }).activityId]
      : []
  )

describe('reconcileLiveActivityTokens', () => {
  it('reports ended a card the server holds for the device and the device no longer shows', async () => {
    deviceShows()
    const { sent } = server({ held: holding('card-a'), due: true })

    await reconcileLiveActivityTokens(DEVICE)

    expect(reportedEnded(sent)).toEqual(['card-a'])
    expect(sent[0]).toMatchObject({
      path: '/activity-push-tokens/active',
      query: { deviceTokenId: DEVICE },
    })
  })

  it('keeps a card the device still shows and posts its token again', async () => {
    deviceShows(card('card-a'))
    const { sent } = server({ held: holding('card-a'), due: true })

    await reconcileLiveActivityTokens(DEVICE)

    await waitFor(() => expect(tokensPosted(sent)).toEqual(['card-a']))
    expect(reportedEnded(sent)).toEqual([])
    expect(endActivity).not.toHaveBeenCalled()
  })

  it('keeps a card on the device that the server did not list', async () => {
    deviceShows(card('card-b'))
    const { sent } = server({ held: holding('card-a'), due: true })

    await reconcileLiveActivityTokens(DEVICE)

    await waitFor(() => expect(tokensPosted(sent)).toEqual(['card-b']))
    expect(reportedEnded(sent)).toEqual(['card-a'])
    expect(endActivity).not.toHaveBeenCalled()
  })

  it('keeps a card that started and reached the server while the app asked what the server holds', async () => {
    deviceShows()
    const { sent } = server({
      held: () => {
        deviceShows(card('card-b'))
        return ok({ activityIds: ['card-b'] })
      },
      due: true,
    })

    await reconcileLiveActivityTokens(DEVICE)

    await waitFor(() => expect(tokensPosted(sent)).toEqual(['card-b']))
    expect(reportedEnded(sent)).toEqual([])
    expect(endActivity).not.toHaveBeenCalled()
  })

  it('ends nothing and stays quiet when an older API does not know the question', async () => {
    deviceShows()
    const warn = warnings()
    const { sent } = server({ held: () => ({ status: 404 }), due: true })

    await expect(reconcileLiveActivityTokens(DEVICE)).resolves.toBeUndefined()

    expect(reportedEnded(sent)).toEqual([])
    expect(warn).not.toHaveBeenCalled()
  })

  it('ends nothing and warns when the server says the device is not the caller’s', async () => {
    deviceShows()
    const warn = warnings()
    const { sent } = server({
      held: () => ({
        status: 404,
        body: { _tag: 'DeviceTokenNotFoundError', token: '' },
      }),
      due: true,
    })

    await reconcileLiveActivityTokens(DEVICE)

    expect(reportedEnded(sent)).toEqual([])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('stays quiet when the server no longer has the card it is told ended', async () => {
    deviceShows()
    const warn = warnings()
    const { sent } = server({
      held: holding('card-a'),
      due: true,
      end: () => ({ status: 404, body: { _tag: 'ActivityNotFoundError' } }),
    })

    await reconcileLiveActivityTokens(DEVICE)

    expect(reportedEnded(sent)).toEqual(['card-a'])
    expect(warn).not.toHaveBeenCalled()
  })

  it('warns when the server fails to end a card', async () => {
    deviceShows()
    const warn = warnings()
    server({
      held: holding('card-a'),
      due: true,
      end: () => ({ status: 500, body: { error: 'boom' } }),
    })

    await reconcileLiveActivityTokens(DEVICE)

    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('reports ended a card the user swiped away that the device still lists as dismissed, and does not post its token', async () => {
    deviceShows(card('card-a', 'dismissed'))
    const { sent } = server({
      held: holding('card-a'),
      due: true,
      leaveTokenPostsUnanswered: true,
    })

    await reconcileLiveActivityTokens(DEVICE)

    expect(reportedEnded(sent)).toEqual(['card-a'])
    expect(tokensPosted(sent)).toEqual([])
    expect(sent.map(({ path }) => path)).not.toContain('/care-tasks')
  })

  it('reports a dismissed card once and ends nothing on the device when no care is due', async () => {
    deviceShows(card('card-a', 'dismissed'))
    const { sent } = server({ held: holding('card-a'), due: false })

    await reconcileLiveActivityTokens(DEVICE)

    expect(reportedEnded(sent)).toEqual(['card-a'])
    expect(endActivity).not.toHaveBeenCalled()
  })

  it.each(['ended', 'unknown'] as const)(
    'keeps the row of a card the device lists as %s and does not post its token',
    async (state) => {
      deviceShows(card('card-a', state))
      const { sent } = server({
        held: holding('card-a'),
        due: true,
        leaveTokenPostsUnanswered: true,
      })

      await reconcileLiveActivityTokens(DEVICE)

      expect(reportedEnded(sent)).toEqual([])
      expect(tokensPosted(sent)).toEqual([])
      expect(endActivity).not.toHaveBeenCalled()
    }
  )

  it('posts the token of a stale card again', async () => {
    deviceShows(card('card-a', 'stale'))
    const { sent } = server({ held: holding('card-a'), due: true })

    await reconcileLiveActivityTokens(DEVICE)

    await waitFor(() => expect(tokensPosted(sent)).toEqual(['card-a']))
    expect(reportedEnded(sent)).toEqual([])
  })

  it('ends no held card on a launch in the background, where the device read can miss a card', async () => {
    appIs('background')
    deviceShows()
    const { sent } = server({ held: holding('card-a'), due: true })

    await reconcileLiveActivityTokens(DEVICE)

    expect(reportedEnded(sent)).toEqual([])
  })

  it.each(['inactive', 'active'] as const)(
    'reports a gone card ended while the app is %s',
    async (state) => {
      appIs(state)
      deviceShows()
      const { sent } = server({ held: holding('card-a'), due: true })

      await reconcileLiveActivityTokens(DEVICE)

      expect(reportedEnded(sent)).toEqual(['card-a'])
    }
  )

  it('still ends a shown card with nothing left to do when the server cannot say what it holds', async () => {
    deviceShows(card('card-a'))
    const { sent } = server({ held: () => ({ status: 500 }), due: false })

    await reconcileLiveActivityTokens(DEVICE)

    expect(endActivity).toHaveBeenCalledWith('card-a')
    expect(reportedEnded(sent)).toEqual(['card-a'])
    expect(tokensPosted(sent)).toEqual([])
  })

  it('ends on the device a card whose token the server refuses for another start, and does not report it ended', async () => {
    deviceShows(card('card-a'), card('card-b'))
    const { sent } = server({
      held: holding('card-b'),
      due: true,
      refuseTokenOf: (activityId) =>
        activityId === 'card-a'
          ? { status: 409, body: { _tag: 'ActivityStartMismatchError' } }
          : undefined,
    })

    await reconcileLiveActivityTokens(DEVICE)

    await waitFor(() => expect(endActivity).toHaveBeenCalledWith('card-a'))
    expect(endActivity).toHaveBeenCalledTimes(1)
    expect(tokensPosted(sent)).toEqual(['card-a', 'card-b'])
    expect(reportedEnded(sent)).toEqual([])
  })

  it('keeps a card on the device and warns when its token post fails another way', async () => {
    deviceShows(card('card-a'))
    const warn = warnings()
    server({
      held: holding('card-a'),
      due: true,
      refuseTokenOf: () => ({ status: 500, body: { error: 'boom' } }),
    })

    await reconcileLiveActivityTokens(DEVICE)

    await waitFor(() => expect(warn).toHaveBeenCalledTimes(1))
    expect(endActivity).not.toHaveBeenCalled()
  })
})
