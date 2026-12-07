import { clientFor } from '@lily/mcp/api-access'
import { escapeInlineMarkdown, ownershipSuffix } from '@lily/mcp/tools/markdown'
import { deathCauseLabel } from '@lily/mcp/widgets/health'
import type { PlantDeathCause } from '@lily/shared/plant'
import { Effect, Option } from 'effect'

export const markPlantDeadEffect = Effect.fn('MCP.markPlantDead')(
  function* (params: {
    readonly plantId: string
    readonly cause?: PlantDeathCause
    readonly note?: string
  }) {
    const apiClient = yield* clientFor('mark_plant_dead')
    const cause = Option.getOrElse(
      Option.fromUndefinedOr(params.cause),
      (): PlantDeathCause => 'unknown'
    )
    const plant = yield* apiClient.markPlantDead(params.plantId, {
      cause,
      note: params.note,
    })

    return {
      text: `Moved **${escapeInlineMarkdown(plant.name)}**${ownershipSuffix(plant)} to the cemetery (${deathCauseLabel(cause)}). Lily stopped its reminders and kept its history. You can revive it in the Lily app.`,
    }
  }
)
