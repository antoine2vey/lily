import { callTool, connectionWith } from '@lily/mcp/__tests__/mocks/call-tool'
import type { IApiClient } from '@lily/mcp/api-client'
import { TOOL_ACCESS } from '@lily/shared/auth/tool-access'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

const PLANT_ID = '3f2b8c1e-5d4a-4b7e-9c0d-1a2b3c4d5e6f'

const NUL = 'Ki\u0000tchen'

const CASES = [
  ['create_room', 'name', 'createRoom', { name: NUL }],
  [
    'create_plant',
    'name',
    'createPlant',
    { name: NUL, wateringFrequencyDays: 7 },
  ],
  ['update_plant', 'name', 'updatePlant', { plantId: PLANT_ID, name: NUL }],
  [
    'care_plant',
    'notes',
    'carePlant',
    { plantId: PLANT_ID, type: 'watering', notes: NUL },
  ],
  [
    'mark_plant_dead',
    'note',
    'markPlantDead',
    { plantId: PLANT_ID, note: NUL },
  ],
] as const

describe('free text in a write tool', () => {
  it.each(CASES)(
    '%s refuses U+0000 in its %s before any API call',
    async (tool, field, method, args) => {
      const sent: unknown[] = []
      const record = (...request: unknown[]) => {
        sent.push(request)
        return Effect.die(new Error('the API was called'))
      }
      const result = await callTool(
        tool,
        args,
        connectionWith([TOOL_ACCESS[tool].scope]),
        { [method]: record } as Partial<IApiClient>
      )

      expect(sent).toEqual([])
      expect(result).toEqual({
        isError: true,
        text: `Text cannot contain the NUL character (U+0000)\n  at ["${field}"]`,
      })
    }
  )
})
