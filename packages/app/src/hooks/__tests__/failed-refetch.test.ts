import { CareTasksResponse } from '@lily/shared'
import { act, waitFor } from '@testing-library/react-native'
import { Schema } from 'effect'
import { mockCareTask, mockCareTasksResponse } from '@/__tests__/fixtures'
import { ok, type Reply, stubApi } from '@/__tests__/utils/fake-api'
import {
  afterApiRequest,
  renderQueryHook,
} from '@/__tests__/utils/query-helpers'
import { useCareTabBadge } from '../useCareTabBadge'
import { useCareTasks } from '../useCareTasks'

const encodeTasks = Schema.encodeSync(CareTasksResponse)

const tasks = mockCareTasksResponse({
  overdue: [
    mockCareTask('0b9f6a2e-6f0c-4d8e-9a51-3c1f2b7d8e01', {
      plantId: '7d2e1c4b-1a3f-4e5d-8b6c-9f0a1b2c3d01',
    }),
  ],
  today: [
    mockCareTask('0b9f6a2e-6f0c-4d8e-9a51-3c1f2b7d8e02', {
      plantId: '7d2e1c4b-1a3f-4e5d-8b6c-9f0a1b2c3d02',
    }),
  ],
})

/** Answers the care tasks list with each reply in turn. */
const careTasksApi = (replies: ReadonlyArray<Reply>) => {
  let calls = 0
  return stubApi(({ method, path }) => {
    if (method !== 'GET' || path !== '/care-tasks') return undefined
    const reply = replies[Math.min(calls, replies.length - 1)]
    calls += 1
    return reply
  })
}

describe('a failed refetch', () => {
  it('keeps the tasks and the tab badge, and reports the failure', async () => {
    const api = careTasksApi([ok(encodeTasks(tasks)), { status: 503 }])
    const { result } = renderQueryHook(() => ({
      tasks: useCareTasks(),
      badge: useCareTabBadge(true),
    }))
    await waitFor(
      () => expect(result.current.tasks.data?.overdue).toHaveLength(1),
      afterApiRequest
    )

    await act(() => result.current.tasks.refetch())

    await waitFor(
      () => expect(result.current.tasks.isApiError).toBe(true),
      afterApiRequest
    )
    expect(api.sent).toHaveLength(2)
    expect(result.current.tasks.data?.overdue).toHaveLength(1)
    expect(result.current.tasks.data?.today).toHaveLength(1)
    expect(result.current.badge).toEqual({ visible: true, count: 2 })
  })

  it('clears the failure when the next refetch succeeds', async () => {
    careTasksApi([
      ok(encodeTasks(tasks)),
      { status: 503 },
      ok(encodeTasks(mockCareTasksResponse({}))),
    ])
    const { result } = renderQueryHook(() => useCareTasks())
    await waitFor(
      () => expect(result.current.data?.overdue).toHaveLength(1),
      afterApiRequest
    )
    await act(() => result.current.refetch())
    await waitFor(
      () => expect(result.current.isApiError).toBe(true),
      afterApiRequest
    )

    await act(() => result.current.refetch())

    await waitFor(
      () => expect(result.current.isApiError).toBe(false),
      afterApiRequest
    )
    expect(result.current.data?.overdue).toEqual([])
    expect(result.current.apiError).toBeUndefined()
  })

  it('reports a failed first load with no data', async () => {
    careTasksApi([{ status: 503 }])
    const { result } = renderQueryHook(() => useCareTasks())

    await waitFor(
      () => expect(result.current.isApiError).toBe(true),
      afterApiRequest
    )
    expect(result.current.data).toBeUndefined()
    expect(result.current.apiError).toBeDefined()
  })
})
