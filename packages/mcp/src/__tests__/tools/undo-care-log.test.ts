import { apiFailure } from '@lily/mcp/__tests__/mocks/api-error'
import { callTool, connectionWith } from '@lily/mcp/__tests__/mocks/call-tool'
import type { IApiClient } from '@lily/mcp/api-client'
import { WRITE_REFUSED } from '@lily/mcp/tools/handlers'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

const PLANT_ID = '3f2b8c1e-5d4a-4b7e-9c0d-1a2b3c4d5e6f'
const CARE_LOG_ID = '0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e'

const undo = async (
  args: Record<string, unknown>,
  answer: ReturnType<IApiClient['deleteCareLog']> = Effect.succeed({
    message: `Care log ${CARE_LOG_ID} deleted successfully`,
  })
) => {
  const sent: unknown[] = []
  const result = await callTool(
    'undo_care_log',
    { plantId: PLANT_ID, careLogId: CARE_LOG_ID, ...args },
    connectionWith(['plants:delete']),
    {
      deleteCareLog: (plantId, careLogId) => {
        sent.push({ plantId, careLogId })
        return answer
      },
    }
  )
  return { sent, result }
}

describe('undo_care_log', () => {
  it('deletes the care log of the plant', async () => {
    const { sent, result } = await undo({})

    expect(sent).toEqual([{ plantId: PLANT_ID, careLogId: CARE_LOG_ID }])
    expect(result).toEqual({
      isError: false,
      text: `Deleted the care log ${CARE_LOG_ID}. Lily recalculated when the plant next needs that care.`,
    })
  })

  it.each([
    ['a care log ID that is not a UUID', { careLogId: 'log-1' }],
    ['a care log ID that carries Markdown', { careLogId: '**x**' }],
    ['no care log ID', { careLogId: undefined }],
  ])('refuses %s without calling the API', async (_, args) => {
    const { sent, result } = await undo(args)

    expect(sent).toEqual([])
    expect(result.isError).toBe(true)
  })

  it('answers an API 404 with the neutral text', async () => {
    const { result } = await undo({}, apiFailure(404, 'DELETE'))

    expect(result).toEqual({
      isError: true,
      text: 'Not found, or not one of your plants or care logs.',
    })
  })

  it('answers an API 403 with who may undo the care', async () => {
    const { result } = await undo({}, apiFailure(403, 'DELETE'))

    expect(result).toEqual({
      isError: true,
      text: WRITE_REFUSED.undo_care_log,
    })
  })
})
