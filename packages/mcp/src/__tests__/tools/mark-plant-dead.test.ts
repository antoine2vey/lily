import {
  apiFailure,
  HOSTILE_NAME,
  HOSTILE_NAME_ESCAPED,
} from '@lily/mcp/__tests__/mocks/api-error'
import { callTool, connectionWith } from '@lily/mcp/__tests__/mocks/call-tool'
import { makePlant } from '@lily/mcp/__tests__/mocks/plant'
import {
  ApiRefusedError,
  type IApiClient,
  PLANT_NOT_FOUND,
} from '@lily/mcp/api-client'
import { WRITE_REFUSED } from '@lily/mcp/tools/handlers'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

const PLANT_ID = '3f2b8c1e-5d4a-4b7e-9c0d-1a2b3c4d5e6f'

const bury = async (
  args: Record<string, unknown>,
  answer: ReturnType<IApiClient['markPlantDead']> = Effect.succeed(
    makePlant({ id: PLANT_ID, name: 'Basil' })
  )
) => {
  const sent: unknown[] = []
  const result = await callTool(
    'mark_plant_dead',
    { plantId: PLANT_ID, ...args },
    connectionWith(['plants:delete']),
    {
      markPlantDead: (plantId, body) => {
        sent.push({ plantId, body })
        return answer
      },
    }
  )
  return { sent, result }
}

describe('mark_plant_dead', () => {
  it('sends the cause and the note, and says the plant can be revived', async () => {
    const { sent, result } = await bury({
      cause: 'overwatering',
      note: 'Root rot',
    })

    expect(sent).toEqual([
      { plantId: PLANT_ID, body: { cause: 'overwatering', note: 'Root rot' } },
    ])
    expect(result).toEqual({
      isError: false,
      text: 'Moved **Basil** to the cemetery (overwatering). Lily stopped its reminders and kept its history. You can revive it in the Lily app.',
    })
  })

  it('records an unknown cause when the model gives none', async () => {
    const { sent, result } = await bury({})

    expect(sent).toEqual([{ plantId: PLANT_ID, body: { cause: 'unknown' } }])
    expect(result.text).toContain('(unknown cause)')
  })

  it.each([
    ['a cause Lily does not know', { cause: 'old age' }],
    ['a note over 500 characters', { note: 'x'.repeat(501) }],
    ['a plant ID that is not a UUID', { plantId: 'basil' }],
  ])('refuses %s without calling the API', async (_, args) => {
    const { sent, result } = await bury(args)

    expect(sent).toEqual([])
    expect(result.isError).toBe(true)
  })

  it('answers an API 404 with the plant text', async () => {
    const { result } = await bury({}, apiFailure(404))

    expect(result).toEqual({ isError: true, text: PLANT_NOT_FOUND })
  })

  it('answers an API 403 with who may bury the plant', async () => {
    const { result } = await bury({}, apiFailure(403))

    expect(result).toEqual({
      isError: true,
      text: WRITE_REFUSED.mark_plant_dead,
    })
  })

  it('reads the reason the API gives for a plant already in the cemetery', async () => {
    const { result } = await bury(
      {},
      Effect.fail(
        new ApiRefusedError({
          statusCode: 409,
          message: 'This plant is already in the cemetery',
        })
      )
    )

    expect(result).toEqual({
      isError: true,
      text: 'This plant is already in the cemetery',
    })
  })

  it('escapes the plant name', async () => {
    const { result } = await bury(
      {},
      Effect.succeed(makePlant({ id: PLANT_ID, name: HOSTILE_NAME }))
    )

    expect(result.text).toContain(`Moved **${HOSTILE_NAME_ESCAPED}**`)
  })
})
