import { clientFor } from '@lily/mcp/api-access'
import { escapeInlineMarkdown, ownershipSuffix } from '@lily/mcp/tools/markdown'
import type { Plant, PlantUpdateRequest } from '@lily/shared/plant'
import { Array, Effect, Option, pipe } from 'effect'

const roomText = (plant: Plant) =>
  pipe(
    Option.fromNullishOr(plant.room),
    Option.map(
      (room) => `**${escapeInlineMarkdown(`${room.icon} ${room.name}`)}**`
    ),
    Option.getOrElse(() => 'no room')
  )

const scheduleText = (plant: Plant) =>
  Array.match(plant.schedules, {
    onEmpty: () => 'no care scheduled',
    onNonEmpty: (schedules) =>
      Array.join(
        Array.map(
          schedules,
          (schedule) =>
            `${schedule.careType} every ${schedule.frequencyDays} days`
        ),
        ', '
      ),
  })

export const updatePlantEffect = Effect.fn('MCP.updatePlant')(function* ({
  plantId,
  ...changes
}: { readonly plantId: string } & PlantUpdateRequest) {
  const apiClient = yield* clientFor('update_plant')
  const plant = yield* apiClient.updatePlant(plantId, changes)

  return {
    text: `Updated **${escapeInlineMarkdown(plant.name)}**${ownershipSuffix(plant)} (ID: ${plant.id}). Room: ${roomText(plant)}. Care: ${scheduleText(plant)}.`,
  }
})
