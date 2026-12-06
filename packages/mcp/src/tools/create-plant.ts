import { clientFor } from '@lily/mcp/api-access'
import { escapeInlineMarkdown, ownershipSuffix } from '@lily/mcp/tools/markdown'
import { LUMINOSITY_LUX_VALUES, PET_TOXICITY_RATING } from '@lily/shared'
import { Effect, Match, pipe, Schema } from 'effect'

export class CreatePlantRefusedError extends Schema.TaggedError<
  CreatePlantRefusedError,
  { readonly brand: unique symbol }
>()('CreatePlantRefusedError', { message: Schema.String }) {}

const BRIGHT_INDIRECT_LUX = LUMINOSITY_LUX_VALUES[3]

export const createPlantEffect = Effect.fn('MCP.createPlant')(
  function* (params: {
    name: string
    wateringFrequencyDays: number
    petSafe?: boolean
    canopy?: boolean
  }) {
    const apiClient = yield* clientFor('create_plant')
    const canopy = params.canopy === true

    const plant = yield* apiClient
      .createPlant({
        name: params.name,
        wateringFrequencyDays: params.wateringFrequencyDays,
        luxNeeded: BRIGHT_INDIRECT_LUX,
        petToxicityRating:
          params.petSafe === true
            ? PET_TOXICITY_RATING.petSafe
            : PET_TOXICITY_RATING.notMarkedSafe,
        owner: canopy ? 'canopy' : 'me',
      })
      .pipe(
        Effect.catchTag('ExternalServiceError', (error) =>
          pipe(
            Match.value(error.statusCode),
            Match.when(
              (status) => status === 404 && canopy,
              () =>
                Effect.fail(
                  new CreatePlantRefusedError({
                    message:
                      'You are not in a Canopy. Create or join one in the Lily app, or add the plant without the canopy option.',
                  })
                )
            ),
            Match.when(403, () =>
              Effect.fail(
                new CreatePlantRefusedError({
                  message: canopy
                    ? 'Your Canopy has reached its plant limit, so Lily did not add this plant. You can try adding it to your own plants without the canopy option.'
                    : 'You have reached your plant limit, so Lily did not add this plant.',
                })
              )
            ),
            Match.orElse(() => Effect.fail(error))
          )
        )
      )

    return {
      text: `Added **${escapeInlineMarkdown(plant.name)}**${ownershipSuffix(plant)} (ID: ${plant.id}). Watering every ${params.wateringFrequencyDays} days, starting today.`,
    }
  }
)
