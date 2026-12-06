import { callTool, connectionWith } from '@lily/mcp/__tests__/mocks/call-tool'
import {
  API_PREFIX,
  ExternalServiceError,
  type RoomWithCount,
} from '@lily/shared'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

const room = (overrides: Partial<RoomWithCount>): RoomWithCount => ({
  id: 'room-1',
  name: 'Living room',
  icon: '🛋️',
  luminosity: null,
  orientation: null,
  isOutdoor: false,
  order: 0,
  userId: 'user-1',
  canopyId: null,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  plantCount: 3,
  ...overrides,
})

const listRooms = (rooms: ReadonlyArray<RoomWithCount>) =>
  callTool('list_rooms', {}, connectionWith(['plants:read']), {
    getRooms: Effect.succeed(rooms),
  })

describe('list_rooms', () => {
  it('lists every room with its plant count, and says which are outdoor or shared with the Canopy', async () => {
    const result = await listRooms([
      room({}),
      room({
        id: 'room-2',
        name: 'Balcony',
        icon: '🌤️',
        isOutdoor: true,
        plantCount: 1,
      }),
      room({
        id: 'room-3',
        name: 'Kitchen',
        icon: '🍳',
        userId: null,
        canopyId: 'canopy-1',
        plantCount: 0,
      }),
    ])

    expect(result).toEqual({
      isError: false,
      text: [
        '## Your Rooms (3)',
        '',
        '- **🛋️ Living room**: 3 plants (ID: room-1)',
        '- **🌤️ Balcony**: 1 plant · outdoor (ID: room-2)',
        '- **🍳 Kitchen**: 0 plants · Canopy (ID: room-3)',
      ].join('\n'),
    })
  })

  it('escapes the markdown and HTML in a room name', async () => {
    const result = await listRooms([room({ name: '**bold** <b>x</b>' })])

    expect(result.text).toContain('**🛋️ \\*\\*bold\\*\\* \\<b\\>x\\</b\\>**')
    expect(result.text).not.toContain('<b>')
  })

  it('keeps a line break in a room name from starting a new list item', async () => {
    const result = await listRooms([room({ name: 'Den\n- **Fake room**' })])

    expect(result.text.split('\n')).toHaveLength(3)
  })

  it('says when there are no rooms', async () => {
    const result = await listRooms([])

    expect(result).toEqual({
      isError: false,
      text: 'You have no rooms yet. Create one with create_room to group your plants.',
    })
  })

  it('reports an API failure without the internal URL', async () => {
    const url = `http://api-withlily.railway.internal:3000${API_PREFIX}/rooms`
    const result = await callTool(
      'list_rooms',
      {},
      connectionWith(['plants:read']),
      {
        getRooms: Effect.fail(
          new ExternalServiceError({
            service: 'lily-api',
            method: 'GET',
            url,
            statusCode: 500,
            message: `StatusCode: non 2xx status code (500 GET ${url})`,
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
