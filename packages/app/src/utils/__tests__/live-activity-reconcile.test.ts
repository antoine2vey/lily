import { CareTasksResponse } from '@lily/shared'
import { waitFor } from '@testing-library/react-native'
import { Schema } from 'effect'
import {
  mockCareTask,
  mockCareTasksResponse,
} from '@/__tests__/fixtures/care-tasks'
import { ok, type SentRequest, stubApi } from '@/__tests__/utils/fake-api'
import { reconcileLiveActivityTokens } from '@/utils/notifications'
import {
  type ActiveActivity,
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

const card = (activityId: string): ActiveActivity => ({
  activityId,
  startId: `start-of-${activityId}`,
  pushToken: `token-of-${activityId}`,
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
  // What the server answers when asked which cards it holds for the device.
  readonly held: (request: SentRequest) => { status: number; body?: unknown }
  readonly due: boolean
}

const server = ({ held, due }: Server) =>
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
      return { status: 201, body: posted(body) }
    }
    if (method === 'PUT' && path.endsWith('/end')) {
      return ok({ message: 'ended' })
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

  it('ends nothing when an older API does not know the question', async () => {
    deviceShows()
    const { sent } = server({ held: () => ({ status: 404 }), due: true })

    await expect(reconcileLiveActivityTokens(DEVICE)).resolves.toBeUndefined()

    expect(reportedEnded(sent)).toEqual([])
  })

  it('still ends a shown card with nothing left to do when the server cannot say what it holds', async () => {
    deviceShows(card('card-a'))
    const { sent } = server({ held: () => ({ status: 500 }), due: false })

    await reconcileLiveActivityTokens(DEVICE)

    expect(endActivity).toHaveBeenCalledWith('card-a')
    expect(reportedEnded(sent)).toEqual(['card-a'])
    expect(tokensPosted(sent)).toEqual([])
  })
})
