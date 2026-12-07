import { apiFailure } from '@lily/mcp/__tests__/mocks/api-error'
import { callTool, connectionWith } from '@lily/mcp/__tests__/mocks/call-tool'
import {
  fakeFileNetwork,
  fileEnvironment,
  PHOTO_URL,
} from '@lily/mcp/__tests__/mocks/file-network'
import type { IApiClient } from '@lily/mcp/api-client'
import { WRITE_REFUSED } from '@lily/mcp/tools/handlers'
import { TOOL_SCOPES } from '@lily/mcp/tools/scopes'
import { describe, expect, it } from 'vitest'

const PLANT_ID = '3f2b8c1e-5d4a-4b7e-9c0d-1a2b3c4d5e6f'
const CARE_LOG_ID = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d'

/** Each write tool, a call it accepts, and its API call answering 403. */
const CALLS: ReadonlyArray<
  readonly [
    keyof typeof WRITE_REFUSED,
    Record<string, unknown>,
    Partial<IApiClient>,
  ]
> = [
  [
    'care_plant',
    { plantId: PLANT_ID, type: 'watering' },
    { carePlant: () => apiFailure(403) },
  ],
  [
    'update_plant',
    { plantId: PLANT_ID, name: 'Fern' },
    { updatePlant: () => apiFailure(403, 'PUT') },
  ],
  ['create_room', { name: 'Den' }, { createRoom: () => apiFailure(403) }],
  [
    'set_vacation',
    { startDate: '2026-12-20', endDate: '2026-12-27' },
    { setVacation: () => apiFailure(403, 'PUT') },
  ],
  [
    'update_reminders',
    { reminderTime: '08:30' },
    { updateReminders: () => apiFailure(403, 'PUT') },
  ],
  [
    'mark_plant_dead',
    { plantId: PLANT_ID, cause: 'overwatering' },
    { markPlantDead: () => apiFailure(403) },
  ],
  [
    'undo_care_log',
    { plantId: PLANT_ID, careLogId: CARE_LOG_ID },
    { deleteCareLog: () => apiFailure(403, 'DELETE') },
  ],
  [
    'delete_plant',
    { plantId: PLANT_ID },
    { deletePlant: () => apiFailure(403, 'DELETE') },
  ],
  [
    'identify_plant',
    { image: { download_url: PHOTO_URL, file_id: 'file-1' } },
    { identifyPlant: () => apiFailure(403) },
  ],
]

describe('a write the API refuses with a 403', () => {
  it('covers every write tool in the table', () => {
    expect(CALLS.map(([tool]) => tool).sort()).toEqual(
      Object.keys(WRITE_REFUSED).sort()
    )
  })

  it.each(CALLS)(
    '%s says Lily refused the change, not that it is not found',
    async (tool, args, api) => {
      const result = await callTool(
        tool,
        args,
        connectionWith([TOOL_SCOPES[tool]]),
        api,
        fileEnvironment(fakeFileNetwork())
      )

      expect(result).toEqual({ isError: true, text: WRITE_REFUSED[tool] })
      expect(result.text).not.toMatch(/not found/i)
    }
  )
})
