import { clientFor } from '@lily/mcp/api-access'
import { escapeInlineMarkdown, ownershipSuffix } from '@lily/mcp/tools/markdown'
import { Effect } from 'effect'

export const deletePlantEffect = Effect.fn('MCP.deletePlant')(
  function* (params: { readonly plantId: string }) {
    const apiClient = yield* clientFor('delete_plant')
    const plant = yield* apiClient.deletePlant(params.plantId)

    return {
      text: `Deleted **${escapeInlineMarkdown(plant.name)}**${ownershipSuffix(plant)} with its care history and photos.`,
    }
  }
)
