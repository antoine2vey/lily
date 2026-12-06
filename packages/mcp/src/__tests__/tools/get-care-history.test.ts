import { callTool, connectionWith } from '@lily/mcp/__tests__/mocks/call-tool'
import { API_PREFIX, CareDay, ExternalServiceError } from '@lily/shared'
import type {
  CareLogHistoryItem,
  CareLogsListResponse,
  RecentActivity,
} from '@lily/shared/care-log'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

const PLANT_ID = '3f2b8c1e-5d4a-4b7e-9c0d-1a2b3c4d5e6f'

const log = (
  day: string,
  overrides: Partial<CareLogHistoryItem> = {}
): CareLogHistoryItem => ({
  id: `log-${day}`,
  type: 'watering',
  date: new Date(`${day}T08:00:00Z`),
  careDay: CareDay.make(day),
  plantId: PLANT_ID,
  createdAt: new Date(`${day}T08:00:00Z`),
  updatedAt: new Date(`${day}T08:00:00Z`),
  performedBy: null,
  ...overrides,
})

const activity = (
  day: string,
  overrides: Partial<RecentActivity> = {}
): RecentActivity => ({
  id: `activity-${day}`,
  type: 'watering',
  plantId: PLANT_ID,
  plantName: 'Monstera',
  date: new Date(`${day}T08:00:00Z`),
  careDay: CareDay.make(day),
  ...overrides,
})

const page = (
  items: ReadonlyArray<CareLogHistoryItem>,
  total: number
): CareLogsListResponse => ({
  items,
  total,
  page: 1,
  limit: items.length,
  hasMore: total > items.length,
})

/** Calls get_care_history and records what it asked the API for. */
const history = async (
  args: Record<string, unknown>,
  logs: CareLogsListResponse = page([], 0),
  activities: ReadonlyArray<RecentActivity> = []
) => {
  const logCalls: Array<{ plantId: string; limit: string | undefined }> = []
  const recentCalls: Array<{ limit: string }> = []
  const result = await callTool(
    'get_care_history',
    args,
    connectionWith(['plants:read']),
    {
      getCareLogs: (plantId, params) => {
        logCalls.push({ plantId, limit: params?.limit })
        return Effect.succeed(logs)
      },
      getRecentActivities: (params) => {
        recentCalls.push(params)
        return Effect.succeed({ items: activities })
      },
    }
  )
  return { result, logCalls, recentCalls }
}

describe('get_care_history for one plant', () => {
  it('lists the plant logs in the order the API returns them, newest first, by care day', async () => {
    const { result, logCalls, recentCalls } = await history(
      { plantId: PLANT_ID, limit: 4 },
      page(
        [
          log('2026-12-04', { type: 'misting', notes: 'leaves dusty' }),
          log('2026-12-03', {
            type: 'fertilization',
            performedBy: { id: 'user-2', name: 'sam_b' },
          }),
          log('2026-12-02', { type: 'repotting' }),
          log('2026-12-01'),
        ],
        12
      )
    )

    expect(logCalls).toEqual([{ plantId: PLANT_ID, limit: '4' }])
    expect(recentCalls).toEqual([])
    expect(result).toEqual({
      isError: false,
      text: [
        '## Care History (4 of 12)',
        '',
        '- 2026-12-04: misting — leaves dusty (log ID: log-2026-12-04)',
        '- 2026-12-03: fertilization by `sam_b` (log ID: log-2026-12-03)',
        '- 2026-12-02: repotting (log ID: log-2026-12-02)',
        '- 2026-12-01: watering (log ID: log-2026-12-01)',
      ].join('\n'),
    })
  })

  it('asks for 20 logs when the model gives no limit', async () => {
    const { logCalls } = await history({ plantId: PLANT_ID })

    expect(logCalls).toEqual([{ plantId: PLANT_ID, limit: '20' }])
  })

  it('escapes the notes and shows the username of whoever cared as it is', async () => {
    const { result } = await history(
      { plantId: PLANT_ID },
      page(
        [
          log('2026-12-04', {
            notes: '**bold** <b>x</b>\n- 2026-12-05: fake',
            performedBy: { id: 'user-2', name: 'sam`_x\n- y' },
          }),
        ],
        1
      )
    )

    expect(result.text).toContain(
      '- 2026-12-04: watering by ``sam`_x - y`` — \\*\\*bold\\*\\* \\<b\\>x\\</b\\> - 2026-12-05: fake'
    )
    expect(result.text.split('\n')).toHaveLength(3)
  })

  it('names no one when whoever cared has no username', async () => {
    const { result } = await history(
      { plantId: PLANT_ID },
      page(
        [log('2026-12-04', { performedBy: { id: 'user-2', name: null } })],
        1
      )
    )

    expect(result.text).toBe(
      '## Care History (1 of 1)\n\n- 2026-12-04: watering (log ID: log-2026-12-04)'
    )
  })

  it('prints the care day, not the UTC day of the instant', async () => {
    const { result } = await history(
      { plantId: PLANT_ID },
      page(
        [
          log('2026-12-07', {
            date: new Date('2026-12-06T23:30:00Z'),
            createdAt: new Date('2026-12-06T23:30:00Z'),
          }),
        ],
        1
      )
    )

    expect(result.text).toContain('- 2026-12-07: watering')
    expect(result.text).not.toContain('2026-12-06')
  })

  it('says when the plant has no care logged', async () => {
    const { result } = await history({ plantId: PLANT_ID })

    expect(result).toEqual({
      isError: false,
      text: 'No care has been logged for this plant yet.',
    })
  })

  it('reports a plant the API refuses without the internal URL', async () => {
    const url = `http://api-withlily.railway.internal:3000${API_PREFIX}/plants/${PLANT_ID}/logs`
    const result = await callTool(
      'get_care_history',
      { plantId: PLANT_ID },
      connectionWith(['plants:read']),
      {
        getCareLogs: () =>
          Effect.fail(
            new ExternalServiceError({
              service: 'lily-api',
              method: 'GET',
              url,
              statusCode: 404,
              message: `StatusCode: non 2xx status code (404 GET ${url})`,
            })
          ),
      }
    )

    expect(result).toEqual({
      isError: true,
      text: 'Not found, or not one of your plants.',
    })
  })
})

describe('get_care_history across plants', () => {
  it('lists the recent care on your own plants with each plant name and id', async () => {
    const { result, logCalls, recentCalls } = await history(
      { limit: 2 },
      undefined,
      [
        activity('2026-12-04', { notes: 'top shelf' }),
        activity('2026-12-03', {
          type: 'misting',
          plantId: 'plant-2',
          plantName: 'Fern',
        }),
      ]
    )

    expect(recentCalls).toEqual([{ limit: '2' }])
    expect(logCalls).toEqual([])
    expect(result).toEqual({
      isError: false,
      text: [
        '## Recent Care on Your Own Plants (2)',
        '',
        `- 2026-12-04: watering · **Monstera** (ID: ${PLANT_ID}) — top shelf (log ID: activity-2026-12-04)`,
        '- 2026-12-03: misting · **Fern** (ID: plant-2) (log ID: activity-2026-12-03)',
        '',
        'Care on a plant shared in a Canopy is listed only when you ask with its plantId.',
      ].join('\n'),
    })
  })

  it('says no care is logged on your own plants and how to read a Canopy plant', async () => {
    const { result } = await history({})

    expect(result).toEqual({
      isError: false,
      text: 'No care has been logged on your own plants yet. Care on a plant shared in a Canopy is listed only when you ask with its plantId.',
    })
  })

  it('prints the care day of each recent action, not the UTC day of the instant', async () => {
    const { result } = await history({}, undefined, [
      activity('2026-12-07', { date: new Date('2026-12-06T23:30:00Z') }),
    ])

    expect(result.text).toContain('- 2026-12-07: watering')
    expect(result.text).not.toContain('2026-12-06')
  })

  it('escapes a plant name', async () => {
    const { result } = await history({}, undefined, [
      activity('2026-12-04', { plantName: '**bold** <b>x</b>' }),
    ])

    expect(result.text).toContain('**\\*\\*bold\\*\\* \\<b\\>x\\</b\\>**')
  })

  it('reports an API failure without the internal URL', async () => {
    const url = `http://api-withlily.railway.internal:3000${API_PREFIX}/care-logs/recent`
    const result = await callTool(
      'get_care_history',
      {},
      connectionWith(['plants:read']),
      {
        getRecentActivities: () =>
          Effect.fail(
            new ExternalServiceError({
              service: 'lily-api',
              method: 'GET',
              url,
              statusCode: 502,
              message: `StatusCode: non 2xx status code (502 GET ${url})`,
            })
          ),
      }
    )

    expect(result).toEqual({
      isError: true,
      text: 'The Lily service could not complete this request. Try again later.',
    })
  })
})

describe('get_care_history arguments', () => {
  it.each([
    ['a plantId that is not a UUID', { plantId: '../care-logs/recent' }],
    ['a limit of 0', { limit: 0 }],
    ['a limit above 50', { limit: 51 }],
    ['a fractional limit', { limit: 2.5 }],
  ])('refuses %s before it calls the API', async (_, args) => {
    const { result, logCalls, recentCalls } = await history(args)

    expect(result.isError).toBe(true)
    expect(logCalls).toEqual([])
    expect(recentCalls).toEqual([])
  })

  it('accepts a limit of 50', async () => {
    const { result, recentCalls } = await history({ limit: 50 })

    expect(result.isError).toBe(false)
    expect(recentCalls).toEqual([{ limit: '50' }])
  })
})
