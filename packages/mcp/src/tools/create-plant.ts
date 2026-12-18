import { createHash } from 'node:crypto'
import { clientFor } from '@lily/mcp/api-access'
import { FrequencyDays } from '@lily/mcp/tools/definitions'
import {
  escapeInlineMarkdown,
  inlineCode,
  ownershipSuffix,
} from '@lily/mcp/tools/markdown'
import {
  type CatalogFailure,
  type CatalogName,
  matchSpecies,
  SpeciesMatch,
} from '@lily/mcp/tools/species-match'
import {
  type CatalogPlant,
  type ExternalServiceError,
  isPetSafe,
  type LanguageCode,
  LUMINOSITY_LUX_VALUES,
  PET_TOXICITY_RATING,
} from '@lily/shared'
import {
  CARE_INTERVAL_MAX_DAYS,
  IdempotencyKey,
  type Plant,
} from '@lily/shared/plant'
import { Array, Effect, Match, Option, pipe, Schema } from 'effect'

export class CreatePlantRefusedError extends Schema.TaggedError<
  CreatePlantRefusedError,
  { readonly brand: unique symbol }
>()('CreatePlantRefusedError', { message: Schema.String }) {}

const BRIGHT_INDIRECT_LUX = LUMINOSITY_LUX_VALUES[3]

const failureOf = (error: ExternalServiceError): CatalogFailure =>
  Match.value(error.statusCode).pipe(
    Match.when(429, (): CatalogFailure => 'busy'),
    Match.when(
      (status) => status === 401 || status === 403,
      (): CatalogFailure => 'refused'
    ),
    Match.orElse((): CatalogFailure => 'unreachable')
  )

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

/**
 * Where a matched plant's pet safety comes from: the catalog, unless the
 * model's petSafe is the more cautious of the two.
 */
type PetSafety = 'catalog' | 'catalogToxic' | 'modelCaution'

const petSafetyOf = (
  entry: CatalogPlant,
  petSafe: boolean | undefined
): PetSafety => {
  const catalogSafe = isPetSafe(entry.petToxicityRating)
  if (catalogSafe && petSafe === false) return 'modelCaution'
  if (!catalogSafe && petSafe === true) return 'catalogToxic'
  return 'catalog'
}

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
  petToxicityRating:
    petSafetyOf(entry, petSafe) === 'modelCaution'
      ? PET_TOXICITY_RATING.notMarkedSafe
      : entry.petToxicityRating,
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

const LANGUAGE_NAMES: Record<LanguageCode, string> = {
  en: 'English',
  fr: 'French',
}

const matchedBy = ({ name, kind }: CatalogName): string =>
  Match.value(kind).pipe(
    Match.when('scientific', () => 'its scientific name'),
    Match.when('common', () => 'its common name'),
    Match.orElse(
      (language) =>
        `its ${LANGUAGE_NAMES[language]} name "${escapeInlineMarkdown(name)}"`
    )
  )

const careLines = (
  entry: CatalogPlant,
  wateringDays: number,
  petSafe: boolean | undefined
) => {
  const all = intervals(entry)
  const kept = Array.filter(all, ({ days }) => isFrequency(days))
  const beyond = Array.filter(all, ({ days }) => !isFrequency(days))
  const petSafety = petSafetyOf(entry, petSafe)
  return [
    `Lily set its care from that entry: ${Array.join(
      [
        ...Array.map(kept, ({ care, days }) => `${care} every ${days} days`),
        petSafety === 'modelCaution'
          ? 'its description, category, light and humidity needs'
          : 'its description, category, light and humidity needs and pet safety',
      ],
      ', '
    )}.`,
    ...Array.map(beyond, ({ care, days }) =>
      days > CARE_INTERVAL_MAX_DAYS
        ? `The catalog has ${care} every ${days} days, more than the ${CARE_INTERVAL_MAX_DAYS} a connection can set, so ${care} has no schedule.`
        : `The catalog's ${care} interval of ${days} days is not a whole number from 1 to ${CARE_INTERVAL_MAX_DAYS}, so ${care} has no schedule.`
    ),
    ...(entry.wateringFrequencyDays === wateringDays
      ? []
      : [
          `The catalog waters this species every ${entry.wateringFrequencyDays} days. update_plant changes the schedule.`,
        ]),
    ...Match.value(petSafety).pipe(
      Match.when('catalog', (): ReadonlyArray<string> => []),
      Match.when('catalogToxic', () => [
        'The catalog rates this species toxic to cats and dogs, so Lily kept it marked toxic and did not apply the statement that it is pet safe.',
      ]),
      Match.when('modelCaution', () => [
        'The catalog rates this species pet safe, but you said it is not, so Lily stored it as not pet safe.',
      ]),
      Match.exhaustive
    ),
  ]
}

const notCheckedLine = (failure: CatalogFailure, asked: string): string =>
  Match.value(failure).pipe(
    Match.when(
      'busy',
      () =>
        `The plant catalog is busy, so Lily did not check ${asked} and added the plant by its name, without catalog care.`
    ),
    Match.when(
      'refused',
      () =>
        `Lily refused the catalog lookup, so it did not check ${asked} and added the plant by its name, without catalog care.`
    ),
    Match.when(
      'unreachable',
      () =>
        `Lily could not reach its plant catalog, so it did not check ${asked} and added the plant by its name, without catalog care.`
    ),
    Match.when(
      'empty',
      () =>
        `Lily's plant catalog has no entries, so it did not check ${asked} and added the plant by its name, without catalog care.`
    ),
    Match.exhaustive
  )

const quoted = (species: string): string => `"${escapeInlineMarkdown(species)}"`

const speciesToSend = (entry: CatalogPlant): string =>
  Option.getOrElse(Option.fromNullishOr(entry.scientificName), () => entry.name)

const closeLines = (
  species: string,
  candidates: ReadonlyArray<CatalogPlant>
): ReadonlyArray<string> => [
  `No exact catalog match was found for ${quoted(species)}, so Lily did not add the plant.`,
  'Close catalog entries, each with the species to send for it:',
  ...Array.map(
    candidates,
    (entry) =>
      `- ${entryName(entry)}: species ${inlineCode(speciesToSend(entry))}`
  ),
  'Ask the user which one this plant is. Then call create_plant again with the species shown for that entry to add the plant with its care, or without species to add it by its name with your values.',
]

const keepThisPlant = (plantId: string): string =>
  `To change its care, call update_plant with ID ${plantId}. Calling create_plant for it again would add a second plant.`

const addedLines = (
  species: string,
  match: SpeciesMatch,
  plantId: string,
  wateringDays: number,
  petSafe: boolean | undefined
): ReadonlyArray<string> => {
  const asked = quoted(species)
  return SpeciesMatch.$match(match, {
    Found: ({ entry, by }) => [
      `Matched ${entryName(entry)} in the Lily catalog by ${matchedBy(by)}.`,
      ...careLines(entry, wateringDays, petSafe),
    ],
    Close: ({ candidates }) => closeLines(species, candidates),
    NotFound: () => [
      `No exact catalog match was found for ${asked}, and no catalog entry is close, so Lily added the plant with your values, without catalog care.`,
      keepThisPlant(plantId),
    ],
    NotChecked: ({ failure }) => [
      notCheckedLine(failure, asked),
      keepThisPlant(plantId),
    ],
  })
}

const uncheckedPetSafety = (petSafe: boolean | undefined): string =>
  `Lily did not check pet safety against its catalog, so the plant is ${Match.value(
    petSafe
  ).pipe(
    Match.when(
      true,
      () => 'marked safe for cats and dogs only because you said it is'
    ),
    Match.when(
      false,
      () => 'not marked safe for cats and dogs, because you said it is not'
    ),
    Match.orElse(
      () => 'not marked safe for cats and dogs, because you did not say it is'
    )
  )}.`

/**
 * Hashes the arguments as the model sent them, so a host retry or a repeated
 * call lands on the plant the first one added. The API scopes keys per user
 * and keeps them 24 hours.
 */
const idempotencyKeyOf = ({
  name,
  wateringFrequencyDays,
  species,
  petSafe,
  canopy,
}: {
  name: string
  wateringFrequencyDays: number
  species?: string
  petSafe?: boolean
  canopy?: boolean
}): IdempotencyKey =>
  IdempotencyKey.make(
    `mcp-${createHash('sha256')
      .update(
        JSON.stringify([name, wateringFrequencyDays, species, petSafe, canopy])
      )
      .digest('hex')}`
  )

const alreadyAdded = (plant: Plant, requested: string): string =>
  `**${escapeInlineMarkdown(plant.name)}** (ID: ${plant.id}) was already added by an identical create_plant call, so Lily added nothing. To add another identical plant, call create_plant again with a different name, such as "${escapeInlineMarkdown(requested)} 2".`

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
        apiClient.searchPlantCatalog().pipe(
          Effect.map((entries) => matchSpecies(species, entries)),
          Effect.catchTag('ExternalServiceError', (error) =>
            Effect.as(
              Effect.logWarning('create_plant catalog lookup failed', error),
              SpeciesMatch.NotChecked({ failure: failureOf(error) })
            )
          ),
          Effect.map((match) => Option.some({ species, match }))
        ),
    })

    const nearMiss = Option.flatMap(lookup, ({ species, match }) =>
      SpeciesMatch.$is('Close')(match)
        ? Option.some(closeLines(species, match.candidates))
        : Option.none()
    )
    if (Option.isSome(nearMiss)) {
      return { text: Array.join(nearMiss.value, '\n') }
    }

    const found = Option.flatMap(lookup, ({ match }) =>
      SpeciesMatch.$is('Found')(match)
        ? Option.some(match.entry)
        : Option.none()
    )

    const { plant, replayed } = yield* apiClient
      .createPlant(
        {
          name: params.name,
          wateringFrequencyDays: params.wateringFrequencyDays,
          luxNeeded: BRIGHT_INDIRECT_LUX,
          petToxicityRating: petToxicity(params.petSafe),
          ...Option.match(found, {
            onNone: () => ({}),
            onSome: (entry) => careFrom(entry, params.petSafe),
          }),
          owner: canopy ? 'canopy' : 'me',
        },
        idempotencyKeyOf(params)
      )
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
            Match.when(422, () =>
              Effect.fail(
                new CreatePlantRefusedError({
                  message:
                    'Lily already added a plant from a create_plant call with these arguments in the last 24 hours, so it added nothing. list_plants shows it. To add another identical plant, call create_plant again with a different name.',
                })
              )
            ),
            Match.orElse(() => Effect.fail(error))
          )
        )
      )

    if (replayed) {
      return { text: alreadyAdded(plant, params.name) }
    }

    return {
      text: Array.join(
        [
          `Added **${escapeInlineMarkdown(plant.name)}**${ownershipSuffix(plant)} (ID: ${plant.id}). Watering every ${params.wateringFrequencyDays} days, starting today.`,
          ...Option.match(lookup, {
            onNone: (): ReadonlyArray<string> => [],
            onSome: ({ species, match }) =>
              addedLines(
                species,
                match,
                plant.id,
                params.wateringFrequencyDays,
                params.petSafe
              ),
          }),
          ...(Option.isNone(found) ? [uncheckedPetSafety(params.petSafe)] : []),
        ],
        '\n'
      ),
    }
  }
)
