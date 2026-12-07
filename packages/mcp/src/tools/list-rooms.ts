import { clientFor } from '@lily/mcp/api-access'
import { escapeInlineMarkdown } from '@lily/mcp/tools/markdown'
import type { RoomWithCount } from '@lily/shared'
import { Array, Effect, Option } from 'effect'

const roomLine = (room: RoomWithCount) => {
  const facts = Array.join(
    [
      room.plantCount === 1 ? '1 plant' : `${room.plantCount} plants`,
      ...(room.isOutdoor ? ['outdoor'] : []),
      ...Option.toArray(
        Option.as(Option.fromNullishOr(room.canopyId), 'Canopy')
      ),
    ],
    ' · '
  )
  return `- **${escapeInlineMarkdown(`${room.icon} ${room.name}`)}**: ${facts} (ID: ${room.id})`
}

export const listRoomsEffect = Effect.fn('MCP.listRooms')(function* () {
  const apiClient = yield* clientFor('list_rooms')
  const rooms = yield* apiClient.getRooms

  return {
    text: Array.match(rooms, {
      onEmpty: () =>
        'You have no rooms yet. Create one with create_room to group your plants.',
      onNonEmpty: (all) =>
        `## Your Rooms (${Array.length(all)})\n\n${Array.join(Array.map(all, roomLine), '\n')}`,
    }),
  }
})
