import { clientFor } from '@lily/mcp/api-access'
import { FrequencyDays } from '@lily/mcp/tools/definitions'
import { escapeInlineMarkdown, ownershipSuffix } from '@lily/mcp/tools/markdown'
import {
  type CatalogPlant,
  LUMINOSITY_LUX_VALUES,
  PET_TOXICITY_RATING,
} from '@lily/shared'
import {
  Array,
  Data,
  Effect,
  Match,
  Option,
  Predicate,
  pipe,
  Schema,
  String,
} from 'effect'

export class CreatePlantRefusedError extends Schema.TaggedError<
  CreatePlantRefusedError,
  { readonly brand: unique symbol }
>()('CreatePlantRefusedError', { message: Schema.String }) {}

const BRIGHT_INDIRECT_LUX = LUMINOSITY_LUX_VALUES[3]

/** The catalog entry a species name found, and how, or why there is none. */
type SpeciesMatch = Data.TaggedEnum<{
  ScientificName: { readonly entry: CatalogPlant }
  CommonName: { readonly entry: CatalogPlant }
  Closest: { readonly entry: CatalogPlant }
  NoMatch: Record<never, never>
  NotChecked: Record<never, never>
}>

const SpeciesMatch = Data.taggedEnum<SpeciesMatch>()

const sameName =
  (species: string) =>
  (name: string | null): boolean =>
    Predicate.isNotNull(name) &&
    String.toLowerCase(name) === String.toLowerCase(species)

const matchSpecies = (
  species: string,
  entries: ReadonlyArray<CatalogPlant>
): SpeciesMatch =>
  pipe(
    Array.findFirst(entries, (entry) =>
      sameName(species)(entry.scientificName)
    ),
    Option.map((entry) => SpeciesMatch.ScientificName({ entry })),
    Option.orElse(() =>
      Option.map(
        Array.findFirst(entries, (entry) => sameName(species)(entry.name)),
        (entry) => SpeciesMatch.CommonName({ entry })
      )
    ),
    Option.orElse(() =>
      Option.map(Array.head(entries), (entry) =>
        SpeciesMatch.Closest({ entry })
      )
    ),
    Option.getOrElse(() => SpeciesMatch.NoMatch())
  )

const entryOf: (match: SpeciesMatch) => Option.Option<CatalogPlant> =
  SpeciesMatch.$match({
    ScientificName: ({ entry }) => Option.some(entry),
    CommonName: ({ entry }) => Option.some(entry),
    Closest: ({ entry }) => Option.some(entry),
    NoMatch: () => Option.none(),
    NotChecked: () => Option.none(),
  })

const isFrequency = Schema.is(FrequencyDays)

/** A catalog interval inside the bound a connection may set, or none. */
const settable = (days: number | null): number | undefined =>
  pipe(
    Option.fromNullishOr(days),
    Option.filter(isFrequency),
    Option.getOrUndefined
  )

const petToxicity = (petSafe: boolean | undefined) =>
  petSafe === true
    ? PET_TOXICITY_RATING.petSafe
    : PET_TOXICITY_RATING.notMarkedSafe

const careFrom = (entry: CatalogPlant, petSafe: boolean | undefined) => ({
  description: Option.getOrUndefined(Option.fromNullishOr(entry.description)),
  category: Option.getOrUndefined(Option.fromNullishOr(entry.category)),
  fertilizationFrequencyDays: settable(entry.fertilizationFrequencyDays),
  mistingFrequencyDays: settable(entry.mistingFrequencyDays),
  repottingFrequencyDays: settable(entry.repottingFrequencyDays),
  luxNeeded: Option.getOrElse(
    Option.fromNullishOr(entry.luxNeeded),
    () => BRIGHT_INDIRECT_LUX
  ),
  lightingRating: entry.lightingRating,
  humidityRating: entry.humidityRating,
  wateringRating: entry.wateringRating,
  petToxicityRating: Predicate.isUndefined(petSafe)
    ? entry.petToxicityRating
    : petToxicity(petSafe),
})

const intervals = (entry: CatalogPlant) =>
  Array.flatMap(
    [
      ['fertilizing', entry.fertilizationFrequencyDays],
      ['misting', entry.mistingFrequencyDays],
      ['repotting', entry.repottingFrequencyDays],
    ] as const,
    ([care, days]) =>
      Option.toArray(
        Option.map(Option.fromNullishOr(days), (n) => ({ care, days: n }))
      )
  )

const entryName = (entry: CatalogPlant) =>
  `**${escapeInlineMarkdown(entry.name)}**${pipe(
    Option.fromNullishOr(entry.scientificName),
    Option.map((latin) => ` (_${escapeInlineMarkdown(latin)}_)`),
    Option.getOrElse(() => '')
  )}`

const careLines = (entry: CatalogPlant, wateringDays: number) => {
  const all = intervals(entry)
  const kept = Array.filter(all, ({ days }) => isFrequency(days))
  const beyond = Array.filter(all, ({ days }) => !isFrequency(days))
  return [
    `Lily set its care from that entry: ${Array.join(
      [
        ...Array.map(kept, ({ care, days }) => `${care} every ${days} days`),
        'its light and humidity needs',
      ],
      ', '
    )}.`,
    ...Array.map(
      beyond,
      ({ care, days }) =>
        `The catalog has ${care} every ${days} days, more than the 365 a connection can set, so ${care} has no schedule.`
    ),
    ...(entry.wateringFrequencyDays === wateringDays
      ? []
      : [
          `The catalog waters this species every ${entry.wateringFrequencyDays} days. update_plant changes the schedule.`,
        ]),
  ]
}

const speciesLines = (
  species: string,
  match: SpeciesMatch,
  wateringDays: number
): ReadonlyArray<string> => {
  const asked = `"${escapeInlineMarkdown(species)}"`
  return SpeciesMatch.$match(match, {
    ScientificName: ({ entry }) => [
      `Matched ${entryName(entry)} in the Lily catalog by its scientific name.`,
      ...careLines(entry, wateringDays),
    ],
    CommonName: ({ entry }) => [
      `Matched ${entryName(entry)} in the Lily catalog by its common name.`,
      ...careLines(entry, wateringDays),
    ],
    Closest: ({ entry }) => [
      `No catalog name is exactly ${asked}, so Lily used the closest entry, ${entryName(entry)}.`,
      ...careLines(entry, wateringDays),
    ],
    NoMatch: () => [
      `No species in the Lily catalog matches ${asked}, so Lily added the plant by its name, without catalog care.`,
    ],
    NotChecked: () => [
      `Lily could not reach its plant catalog, so it did not check ${asked} and added the plant by its name, without catalog care.`,
    ],
  })
}

export const createPlantEffect = Effect.fn('MCP.createPlant')(
  function* (params: {
    name: string
    wateringFrequencyDays: number
    species?: string
    petSafe?: boolean
    canopy?: boolean
  }) {
    const apiClient = yield* clientFor('create_plant')
    const canopy = params.canopy === true

    const lookup = yield* Option.match(Option.fromNullishOr(params.species), {
      onNone: () =>
        Effect.succeed(Option.none<{ species: string; match: SpeciesMatch }>()),
      onSome: (species) =>
        apiClient.searchPlantCatalog(species).pipe(
          Effect.map((entries) => matchSpecies(species, entries)),
          Effect.catchTag('ExternalServiceError', (error) =>
            Effect.as(
              Effect.logWarning('create_plant catalog lookup failed', error),
              SpeciesMatch.NotChecked()
            )
          ),
          Effect.map((match) => Option.some({ species, match }))
        ),
    })

    const plant = yield* apiClient
      .createPlant({
        name: params.name,
        wateringFrequencyDays: params.wateringFrequencyDays,
        luxNeeded: BRIGHT_INDIRECT_LUX,
        petToxicityRating: petToxicity(params.petSafe),
        ...pipe(
          lookup,
          Option.flatMap(({ match }) => entryOf(match)),
          Option.match({
            onNone: () => ({}),
            onSome: (entry) => careFrom(entry, params.petSafe),
          })
        ),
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
      text: Array.join(
        [
          `Added **${escapeInlineMarkdown(plant.name)}**${ownershipSuffix(plant)} (ID: ${plant.id}). Watering every ${params.wateringFrequencyDays} days, starting today.`,
          ...Option.match(lookup, {
            onNone: () => [],
            onSome: ({ species, match }) =>
              speciesLines(species, match, params.wateringFrequencyDays),
          }),
        ],
        '\n'
      ),
    }
  }
)
