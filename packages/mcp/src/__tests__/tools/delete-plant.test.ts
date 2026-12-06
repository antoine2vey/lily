import {
  apiFailure,
  HOSTILE_NAME,
  HOSTILE_NAME_ESCAPED,
} from '@lily/mcp/__tests__/mocks/api-error'
import { callTool, connectionWith } from '@lily/mcp/__tests__/mocks/call-tool'
import { makePlant } from '@lily/mcp/__tests__/mocks/plant'
import { type IApiClient, PLANT_NOT_FOUND } from '@lily/mcp/api-client'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

const PLANT_ID = '3f2b8c1e-5d4a-4b7e-9c0d-1a2b3c4d5e6f'

const remove = async (
  args: Record<string, unknown>,
  answer: ReturnType<IApiClient['deletePlant']> = Effect.succeed(
    makePlant({ id: PLANT_ID, name: 'Test fern' })
  )
) => {
  const sent: string[] = []
  const result = await callTool(
    'delete_plant',
    { plantId: PLANT_ID, ...args },
    connectionWith(['plants:delete']),
    {
      deletePlant: (plantId) => {
        sent.push(plantId)
        return answer
      },
    }
  )
  return { sent, result }
}

describe('delete_plant', () => {
  it('deletes the plant and names what went with it', async () => {
    const { sent, result } = await remove({})

    expect(sent).toEqual([PLANT_ID])
    expect(result).toEqual({
      isError: false,
      text: 'Deleted **Test fern** with its care history and photos.',
    })
  })

  it('refuses a plant ID that is not a UUID without calling the API', async () => {
    const { sent, result } = await remove({ plantId: 'every-plant' })

    expect(sent).toEqual([])
    expect(result.isError).toBe(true)
  })

  it('answers an API 404 with the plant text', async () => {
    const { result } = await remove({}, apiFailure(404, 'DELETE'))

    expect(result).toEqual({ isError: true, text: PLANT_NOT_FOUND })
  })

  it('answers an API 403 on a shared plant with who may delete it', async () => {
    const { result } = await remove({}, apiFailure(403, 'DELETE'))

    expect(result).toEqual({
      isError: true,
      text: 'Lily refused to delete this plant, so it stays. A plant shared in a Canopy can be deleted only by the member who added it or by the Canopy owner, and a plant you look after for someone else only by its owner.',
    })
  })

  it('escapes the plant name', async () => {
    const { result } = await remove(
      {},
      Effect.succeed(makePlant({ id: PLANT_ID, name: HOSTILE_NAME }))
    )

    expect(result.text).toBe(
      `Deleted **${HOSTILE_NAME_ESCAPED}** with its care history and photos.`
    )
  })

  it('needs plants:delete, so a plants:write connection gets the challenge text', async () => {
    const result = await callTool(
      'delete_plant',
      { plantId: PLANT_ID },
      connectionWith(['plants:read', 'plants:write']),
      { deletePlant: () => Effect.die('the API must not be called') }
    )

    expect(result).toEqual({
      isError: true,
      text: 'The delete_plant tool needs the plants:delete scope, which this connection was not granted. Reconnect Lily to grant it.',
    })
  })
})
