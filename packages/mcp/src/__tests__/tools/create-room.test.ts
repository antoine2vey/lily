import {
  apiFailure,
  HOSTILE_NAME,
  HOSTILE_NAME_ESCAPED,
} from '@lily/mcp/__tests__/mocks/api-error'
import { callTool, connectionWith } from '@lily/mcp/__tests__/mocks/call-tool'
import type { IApiClient } from '@lily/mcp/api-client'
import type { Room } from '@lily/shared'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

const ROOM_ID = '7a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d'

const room = (overrides: Partial<Room> = {}): Room => ({
  id: ROOM_ID,
  name: 'Kitchen',
  icon: '🏠',
  luminosity: null,
  orientation: null,
  isOutdoor: false,
  order: 1,
  userId: 'user-1',
  canopyId: null,
  createdAt: new Date('2026-12-01'),
  updatedAt: new Date('2026-12-01'),
  ...overrides,
})

type CreateRoomBody = Parameters<IApiClient['createRoom']>[0]

const create = async (
  args: Record<string, unknown>,
  answer: ReturnType<IApiClient['createRoom']> = Effect.succeed(room())
) => {
  const sent: CreateRoomBody[] = []
  const result = await callTool(
    'create_room',
    args,
    connectionWith(['plants:write']),
    {
      createRoom: (body) => {
        sent.push(body)
        return answer
      },
    }
  )
  return { sent, result }
}

describe('create_room', () => {
  it('creates a room of your own, indoors, by default', async () => {
    const { sent, result } = await create({ name: ' Kitchen ' })

    expect(sent).toEqual([{ name: 'Kitchen', isOutdoor: false, owner: 'me' }])
    expect(result).toEqual({
      isError: false,
      text: `Created the room **🏠 Kitchen** (ID: ${ROOM_ID}). Move a plant into it with update_plant.`,
    })
  })

  it('creates an outdoor room in the Canopy', async () => {
    const { sent, result } = await create(
      { name: 'Balcony', outdoor: true, canopy: true },
      Effect.succeed(
        room({ name: 'Balcony', isOutdoor: true, canopyId: 'canopy-1' })
      )
    )

    expect(sent).toEqual([
      { name: 'Balcony', isOutdoor: true, owner: 'canopy' },
    ])
    expect(result.text).toBe(
      `Created the room **🏠 Balcony** in your Canopy, outdoors (ID: ${ROOM_ID}). Move a plant into it with update_plant.`
    )
  })

  it.each([
    ['an empty name', { name: '  ' }],
    ['a name over 50 characters', { name: 'x'.repeat(51) }],
  ])('refuses %s without calling the API', async (_, args) => {
    const { sent, result } = await create(args)

    expect(sent).toEqual([])
    expect(result.isError).toBe(true)
  })

  it.each([
    [
      404,
      'Lily could not find where to create this room. A Canopy room needs a Canopy you belong to.',
    ],
    [403, 'Lily refused to create this room, so nothing was created.'],
  ])('answers an API %i with its own text', async (status, text) => {
    const { result } = await create(
      { name: 'Den', canopy: true },
      apiFailure(status)
    )

    expect(result).toEqual({ isError: true, text })
  })

  it('escapes the room name', async () => {
    const { result } = await create(
      { name: 'x' },
      Effect.succeed(room({ name: HOSTILE_NAME }))
    )

    expect(result.text).toContain(`**🏠 ${HOSTILE_NAME_ESCAPED}**`)
  })
})
