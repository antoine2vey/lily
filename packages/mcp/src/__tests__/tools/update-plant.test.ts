import {
  apiFailure,
  HOSTILE_NAME,
  HOSTILE_NAME_ESCAPED,
} from '@lily/mcp/__tests__/mocks/api-error'
import { callTool, connectionWith } from '@lily/mcp/__tests__/mocks/call-tool'
import { makePlant, seen } from '@lily/mcp/__tests__/mocks/plant'
import type { IApiClient } from '@lily/mcp/api-client'
import type { PlantUpdateRequest } from '@lily/shared/plant'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

const PLANT_ID = '3f2b8c1e-5d4a-4b7e-9c0d-1a2b3c4d5e6f'
const ROOM_ID = '7a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d'

const KITCHEN = {
  id: ROOM_ID,
  name: 'Kitchen',
  icon: '🍳',
  luminosity: null,
  orientation: null,
  isOutdoor: false,
}

const update = async (
  args: Record<string, unknown>,
  answer: ReturnType<IApiClient['updatePlant']> = Effect.succeed(
    makePlant({ id: PLANT_ID })
  )
) => {
  const sent: Array<{ plantId: string; body: PlantUpdateRequest }> = []
  const result = await callTool(
    'update_plant',
    { plantId: PLANT_ID, ...args },
    connectionWith(['plants:write']),
    {
      updatePlant: (plantId, body) => {
        sent.push({ plantId, body })
        return answer
      },
    }
  )
  return { sent, result }
}

describe('update_plant', () => {
  it('sends only the fields the model passed and shows the plant as the API returns it', async () => {
    const { sent, result } = await update(
      { name: 'Kitchen monstera', roomId: ROOM_ID, wateringFrequencyDays: 10 },
      Effect.succeed(
        makePlant({
          id: PLANT_ID,
          name: 'Kitchen monstera',
          roomId: ROOM_ID,
          room: KITCHEN,
          schedules: seen([
            {
              careType: 'watering',
              frequencyDays: 10,
              lastCareAt: null,
              nextCareAt: null,
            },
          ]),
        })
      )
    )

    expect(sent).toEqual([
      {
        plantId: PLANT_ID,
        body: {
          name: 'Kitchen monstera',
          roomId: ROOM_ID,
          wateringFrequencyDays: 10,
        },
      },
    ])
    expect(result).toEqual({
      isError: false,
      text: `Updated **Kitchen monstera** (ID: ${PLANT_ID}). Room: **🍳 Kitchen**. Care: watering every 10 days.`,
    })
  })

  it('takes a plant out of its room and stops a schedule with null', async () => {
    const { sent, result } = await update({
      roomId: null,
      fertilizationFrequencyDays: null,
    })

    expect(sent[0]?.body).toEqual({
      roomId: null,
      fertilizationFrequencyDays: null,
    })
    expect(result.text).toContain('Room: no room.')
  })

  it('trims the name', async () => {
    const { sent } = await update({ name: '  Fern  ' })

    expect(sent[0]?.body).toEqual({ name: 'Fern' })
  })

  it.each([
    ['no change at all', {}],
    ['an empty name', { name: '   ' }],
    ['a watering interval of 0 days', { wateringFrequencyDays: 0 }],
    ['a room ID that is not a UUID', { roomId: 'kitchen' }],
  ])('refuses %s without calling the API', async (_, args) => {
    const { sent, result } = await update(args)

    expect(sent).toEqual([])
    expect(result.isError).toBe(true)
  })

  it.each([
    [404, 'Not found, or not one of your plants or rooms.'],
    [403, 'Lily refused this change to the plant, so nothing was saved.'],
  ])('answers an API %i with its own text', async (status, text) => {
    const { result } = await update({ name: 'Fern' }, apiFailure(status, 'PUT'))

    expect(result).toEqual({ isError: true, text })
  })

  it('escapes the plant and room names', async () => {
    const { result } = await update(
      { name: 'x' },
      Effect.succeed(
        makePlant({
          id: PLANT_ID,
          name: HOSTILE_NAME,
          room: { ...KITCHEN, name: '*Den*' },
        })
      )
    )

    expect(result.text).toContain(`Updated **${HOSTILE_NAME_ESCAPED}**`)
    expect(result.text).toContain('Room: **🍳 \\*Den\\***.')
  })
})
