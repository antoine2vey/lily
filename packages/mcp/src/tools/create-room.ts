import { ApiClient } from '@lily/mcp/api-client'
import { escapeInlineMarkdown } from '@lily/mcp/tools/markdown'
import { Effect } from 'effect'

export const createRoomEffect = Effect.fn('MCP.createRoom')(function* (params: {
  readonly name: string
  readonly outdoor?: boolean
  readonly canopy?: boolean
}) {
  const apiClient = yield* ApiClient
  const canopy = params.canopy === true
  const room = yield* apiClient.createRoom({
    name: params.name,
    isOutdoor: params.outdoor === true,
    owner: canopy ? 'canopy' : 'me',
  })

  return {
    text: `Created the room **${escapeInlineMarkdown(`${room.icon} ${room.name}`)}**${canopy ? ' in your Canopy' : ''}${room.isOutdoor ? ', outdoors' : ''} (ID: ${room.id}). Move a plant into it with update_plant.`,
  }
})
