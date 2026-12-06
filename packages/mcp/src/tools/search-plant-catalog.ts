import { clientFor } from '@lily/mcp/api-access'
import { escapeInlineMarkdown } from '@lily/mcp/tools/markdown'
import type { CatalogPlant } from '@lily/shared'
import { Array, Effect, Option, pipe } from 'effect'

/** The catalog search has no page size, so the tool shows the first ones. */
export const CATALOG_RESULTS_SHOWN = 10

const every = (careType: string, days: number | null) =>
  Option.toArray(
    Option.map(Option.fromNullishOr(days), (n) => `${careType} every ${n} days`)
  )

const speciesLines = (plant: CatalogPlant) => {
  const names = pipe(
    Option.fromNullishOr(plant.scientificName),
    Option.map((latin) => ` (_${escapeInlineMarkdown(latin)}_)`),
    Option.getOrElse(() => '')
  )
  const facts = Array.join(
    [
      ...Option.toArray(
        Option.map(Option.fromNullishOr(plant.category), escapeInlineMarkdown)
      ),
      ...every('water', plant.wateringFrequencyDays),
      ...every('fertilize', plant.fertilizationFrequencyDays),
      ...every('mist', plant.mistingFrequencyDays),
      `light needs ${plant.lightingRating}/100`,
      `humidity needs ${plant.humidityRating}/100`,
      `pet toxicity ${plant.petToxicityRating}/100`,
    ],
    ' · '
  )
  return `- **${escapeInlineMarkdown(plant.name)}**${names}: ${facts}`
}

export const searchPlantCatalogEffect = Effect.fn('MCP.searchPlantCatalog')(
  function* (params: { query: string }) {
    const apiClient = yield* clientFor('search_plant_catalog')
    const matches = yield* apiClient.searchPlantCatalog(params.query)
    const shown = Array.take(matches, CATALOG_RESULTS_SHOWN)
    const more = Array.length(matches) - Array.length(shown)

    return {
      text: Array.match(shown, {
        onEmpty: () =>
          `No species in the Lily catalog matches "${escapeInlineMarkdown(params.query)}".`,
        onNonEmpty: (species) =>
          Array.join(
            [
              `## Plant Catalog (${Array.length(matches)} found)`,
              '',
              ...Array.map(species, speciesLines),
              ...(more > 0
                ? [
                    '',
                    `${more} more matched. Search with a more precise name to narrow it.`,
                  ]
                : []),
            ],
            '\n'
          ),
      }),
    }
  }
)
