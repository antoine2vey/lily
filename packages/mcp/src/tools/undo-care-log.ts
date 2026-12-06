import { clientFor } from '@lily/mcp/api-access'
import { Effect } from 'effect'

export const undoCareLogEffect = Effect.fn('MCP.undoCareLog')(
  function* (params: { readonly plantId: string; readonly careLogId: string }) {
    const apiClient = yield* clientFor('undo_care_log')
    yield* apiClient.deleteCareLog(params.plantId, params.careLogId)

    return {
      text: `Deleted the care log ${params.careLogId}. Lily recalculated when the plant next needs that care.`,
    }
  }
)
