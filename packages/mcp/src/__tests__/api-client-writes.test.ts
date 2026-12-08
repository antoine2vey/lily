import { callToolOn, connectionWith } from '@lily/mcp/__tests__/mocks/call-tool'
import { makePlant } from '@lily/mcp/__tests__/mocks/plant'
import { ApiClientLive } from '@lily/mcp/api-client'
import { API_PREFIX } from '@lily/shared'
import type { Scope } from '@lily/shared/auth'
import { Plant } from '@lily/shared/plant'
import { CATALOG } from '@lily/shared/plant-catalog'
import { ConfigProvider, Layer, Schema } from 'effect'
import { FetchHttpClient } from 'effect/http'
import { describe, expect, it } from 'vitest'

const PLANT_ID = '3f2b8c1e-5d4a-4b7e-9c0d-1a2b3c4d5e6f'

const PLANT_BODY = Schema.encodeSync(Schema.toCodecJson(Plant))(
  makePlant({ id: PLANT_ID })
)

/** The real API client on a fetch that answers every request with `answer`. */
const call = async (
  name: string,
  args: Record<string, unknown>,
  scope: Scope,
  answer: () => Response
) => {
  const requests: Request[] = []
  const client = ApiClientLive.pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(
      Layer.succeed(FetchHttpClient.Fetch, ((
        input: RequestInfo | URL,
        init?: RequestInit
      ) => {
        requests.push(new Request(input, init))
        return Promise.resolve(answer())
      }) as typeof fetch)
    ),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          API_BASE_URL: 'http://api.test',
          SERVICE_TOKEN_SECRET: 'secret',
        })
      )
    )
  )
  const result = await callToolOn(client, name, args, connectionWith([scope]))
  return { requests, result }
}

describe('a write the API refuses', () => {
  it('reads a repeated care as the reason the API gives', async () => {
    const { result } = await call(
      'care_plant',
      { plantId: PLANT_ID, type: 'watering' },
      'plants:write',
      () =>
        Response.json(
          {
            _tag: 'AlreadyCaredTodayError',
            careType: 'watering',
            message: 'This care action was already logged today',
          },
          { status: 409 }
        )
    )

    expect(result).toEqual({
      isError: true,
      text: 'This care action was already logged today',
    })
  })

  it('escapes the reason', async () => {
    const { result } = await call(
      'mark_plant_dead',
      { plantId: PLANT_ID },
      'plants:delete',
      () =>
        Response.json({ message: 'Already **dead** [x](y)' }, { status: 409 })
    )

    expect(result.text).toBe('Already \\*\\*dead\\*\\* \\[x\\]\\(y\\)')
  })

  it.each([
    ['a 409 without a reason', () => new Response('conflict', { status: 409 })],
    [
      'a 500 with a reason',
      () => Response.json({ message: 'db down at 10.0.0.3' }, { status: 500 }),
    ],
  ])('keeps the generic text for %s', async (_, answer) => {
    const { result } = await call(
      'care_plant',
      { plantId: PLANT_ID, type: 'watering' },
      'plants:write',
      answer
    )

    expect(result).toEqual({
      isError: true,
      text: 'The Lily service could not complete this request. Try again later.',
    })
  })

  it('reads a 400 as the reason the API gives', async () => {
    const { result } = await call(
      'set_vacation',
      { startDate: '2025-12-10', endDate: '2026-12-08' },
      'account:write',
      () =>
        Response.json(
          {
            _tag: 'VacationDateError',
            message: 'Start date must be today or later',
          },
          { status: 400 }
        )
    )

    expect(result).toEqual({
      isError: true,
      text: 'Start date must be today or later',
    })
  })

  it('keeps the not-found text for a 404 with a reason', async () => {
    const { result } = await call(
      'delete_plant',
      { plantId: PLANT_ID },
      'plants:delete',
      () =>
        Response.json(
          { _tag: 'PlantNotFoundError', message: `no plant ${PLANT_ID}` },
          { status: 404 }
        )
    )

    expect(result).toEqual({
      isError: true,
      text: 'Not found, or not one of your plants.',
    })
  })
})

describe('what each write sends', () => {
  it.each([
    [
      'as added when the API does not mark it replayed',
      {},
      'Added **Monstera**',
    ],
    [
      'as already added when the API marks it replayed',
      { 'idempotent-replayed': 'true' },
      '**Monstera** (ID: 3f2b8c1e-5d4a-4b7e-9c0d-1a2b3c4d5e6f) was already added',
    ],
  ])(
    'create_plant sends an Idempotency-Key and reads the plant %s',
    async (_, headers, answer) => {
      const { requests, result } = await call(
        'create_plant',
        { name: 'Monstera', wateringFrequencyDays: 7 },
        'plants:write',
        () => Response.json(PLANT_BODY, { status: 201, headers })
      )

      expect(
        requests.map((request) => request.headers.get('idempotency-key'))
      ).toEqual([expect.stringMatching(/^mcp-[0-9a-f]{64}$/)])
      expect(result.text).toContain(answer)
    }
  )

  it('update_plant sends the changes as the multipart data field', async () => {
    const { requests } = await call(
      'update_plant',
      { plantId: PLANT_ID, name: 'Fern', roomId: null },
      'plants:write',
      () => Response.json(PLANT_BODY)
    )
    const [request] = requests
    const form = await request?.formData()

    expect(request?.method).toBe('PUT')
    expect(new URL(request?.url ?? '').pathname).toBe(
      `${API_PREFIX}/plants/${PLANT_ID}`
    )
    expect(JSON.parse(String(form?.get('data')))).toEqual({
      name: 'Fern',
      roomId: null,
    })
    expect(form?.has('image')).toBe(false)
  })

  it('undo_care_log deletes the care log it was given, under its plant', async () => {
    const careLogId = '0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e'

    const { requests } = await call(
      'undo_care_log',
      { plantId: PLANT_ID, careLogId },
      'plants:delete',
      () => Response.json({ message: `Care log ${careLogId} deleted` })
    )

    expect(
      requests.map((request) => [request.method, new URL(request.url).pathname])
    ).toEqual([
      ['DELETE', `${API_PREFIX}/plants/${PLANT_ID}/logs/${careLogId}`],
    ])
  })

  it.each([
    ['takes an interval of 1095 days', 1095, 1],
    ['refuses an interval of 1096 days before it calls the API', 1096, 0],
  ])('update_plant %s', async (_, days, calls) => {
    const { requests, result } = await call(
      'update_plant',
      { plantId: PLANT_ID, wateringFrequencyDays: days },
      'plants:write',
      () => Response.json(PLANT_BODY)
    )

    expect(requests).toHaveLength(calls)
    expect(result.isError).toBe(calls === 0)
  })

  it.each(CATALOG.map((species) => [species.scientificName, species] as const))(
    "update_plant takes the care of the catalog's %s",
    async (_, species) => {
      const { requests, result } = await call(
        'update_plant',
        {
          plantId: PLANT_ID,
          wateringFrequencyDays: species.wateringFrequencyDays,
          fertilizationFrequencyDays: species.fertilizationFrequencyDays,
          mistingFrequencyDays: species.mistingFrequencyDays,
          repottingFrequencyDays: species.repottingFrequencyDays,
        },
        'plants:write',
        () => Response.json(PLANT_BODY)
      )

      expect(result.isError).toBe(false)
      expect(requests).toHaveLength(1)
    }
  )

  it('set_vacation sends each picked day as its UTC midnight', async () => {
    const { requests } = await call(
      'set_vacation',
      { startDate: '2026-12-20', endDate: '2026-12-27' },
      'account:write',
      () =>
        Response.json({
          status: 'scheduled',
          startDate: '2026-12-20T00:00:00.000Z',
          endDate: '2026-12-27T00:00:00.000Z',
        })
    )

    expect(await requests[0]?.json()).toEqual({
      startDate: '2026-12-20T00:00:00.000Z',
      endDate: '2026-12-27T00:00:00.000Z',
    })
  })

  it('update_reminders reads the keys an older API answers with the whole settings document', async () => {
    const { requests, result } = await call(
      'update_reminders',
      { reminderTime: '08:30' },
      'account:write',
      () =>
        Response.json({
          email: 'fern@example.test',
          preferredNotificationTime: '08:30',
          notifications: { careReminders: true, ads: false },
        })
    )

    expect(await requests[0]?.json()).toEqual({
      preferredNotificationTime: '08:30',
    })
    expect(result.text).not.toContain('fern@example.test')
    expect(result.text).toContain('- Reminder time: 08:30')
  })
})
