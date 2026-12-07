import { clientFor } from '@lily/mcp/api-access'
import { FrequencyDays } from '@lily/mcp/tools/definitions'
import { escapeInlineMarkdown, ownershipSuffix } from '@lily/mcp/tools/markdown'
import {
  type CatalogPlant,
  type ExternalServiceError,
  isPetSafe,
  type LanguageCode,
  LUMINOSITY_LUX_VALUES,
  PET_TOXICITY_RATING,
} from '@lily/shared'
import { CARE_INTERVAL_MAX_DAYS } from '@lily/shared/plant'
import { CATALOG } from '@lily/shared/plant-catalog'
import {
  Array,
  Data,
  Effect,
  Match,
  Option,
  Order,
  Predicate,
  pipe,
  Record,
  Schema,
  String,
} from 'effect'

export class CreatePlantRefusedError extends Schema.TaggedError<
  CreatePlantRefusedError,
  { readonly brand: unique symbol }
>()('CreatePlantRefusedError', { message: Schema.String }) {}

const BRIGHT_INDIRECT_LUX = LUMINOSITY_LUX_VALUES[3]

const MAX_CANDIDATES = 5

/**
 * A name the catalog holds for an entry: its scientific name, the common name
 * the API serves in the user's language, or the common name in a language.
 */
interface CatalogName {
  readonly name: string
  readonly kind: 'scientific' | 'common' | LanguageCode
}

type CatalogFailure = 'busy' | 'refused' | 'unreachable'

/**
 * What the catalog says about a species. Only `Close` adds no plant: the
 * model asks the user which entry it is, then calls again.
 */
type SpeciesMatch = Data.TaggedEnum<{
  Found: { readonly entry: CatalogPlant; readonly by: CatalogName }
  Close: { readonly candidates: Array.NonEmptyReadonlyArray<CatalogPlant> }
  NotFound: {}
  NotChecked: { readonly failure: CatalogFailure }
}>

const SpeciesMatch = Data.taggedEnum<SpeciesMatch>()

const QUOTED_CULTIVAR = /\s+['‘’"“”][^'‘’"“”]*['‘’"“”]/gu

/**
 * The words of a name without case, accents, punctuation or a quoted
 * cultivar: "Epipremnum aureum 'Marble Queen'" reads "epipremnum aureum".
 */
const wordsOf = (text: string): ReadonlyArray<string> =>
  pipe(
    text,
    String.normalize('NFKD'),
    String.replaceAll(/\p{M}/gu, ''),
    String.toLowerCase,
    String.replaceAll('œ', 'oe'),
    String.replaceAll('æ', 'ae'),
    String.replaceAll(QUOTED_CULTIVAR, ' '),
    String.split(/[^\p{L}\p{N}]+/u),
    Array.filter(String.isNonEmpty)
  )

const normalized = (text: string): string => Array.join(wordsOf(text), ' ')

/** Words of catalog names that tell no species apart. */
const GENERIC_WORDS: ReadonlyArray<string> = ['plant', 'plante', 'of', 'de']

const telling = (words: ReadonlyArray<string>): ReadonlyArray<string> =>
  Array.filter(words, (word) => !Array.contains(GENERIC_WORDS, word))

const translationsOf = (entry: CatalogPlant): ReadonlyArray<CatalogName> =>
  pipe(
    Array.findFirst(
      CATALOG,
      (row) => row.scientificName === entry.scientificName
    ),
    Option.map(({ translations }) =>
      Array.map(
        Record.toEntries(translations),
        ([language, { name }]): CatalogName => ({ name, kind: language })
      )
    ),
    Option.getOrElse((): ReadonlyArray<CatalogName> => [])
  )

/** Every name of an entry, the scientific name first. */
const namesOf = (entry: CatalogPlant): ReadonlyArray<CatalogName> => [
  ...Option.toArray(
    Option.map(
      Option.fromNullishOr(entry.scientificName),
      (name): CatalogName => ({ name, kind: 'scientific' })
    )
  ),
  { name: entry.name, kind: 'common' },
  ...translationsOf(entry),
]

/** Two words of which one is the other, or starts it with 3 letters or more. */
const related = (a: string, b: string): boolean =>
  a === b ||
  (Math.min(a.length, b.length) >= 3 &&
    (String.startsWith(b)(a) || String.startsWith(a)(b)))

/**
 * How close an entry is to the asked words: 2 for each word that relates to a
 * word of one of its names, 1 for one that relates only to its family or
 * category.
 */
const closeness = (
  asked: ReadonlyArray<string>,
  entry: CatalogPlant
): number => {
  const nameWords = telling(
    Array.flatMap(namesOf(entry), ({ name }) => wordsOf(name))
  )
  const groupWords = Array.flatMap(
    Array.filter([entry.family, entry.category], Predicate.isNotNull),
    wordsOf
  )
  const relatesTo = (words: ReadonlyArray<string>) => (word: string) =>
    Array.some(words, (other) => related(word, other))
  return Array.reduce(asked, 0, (total, word) =>
    Match.value(word).pipe(
      Match.when(relatesTo(nameWords), () => total + 2),
      Match.when(relatesTo(groupWords), () => total + 1),
      Match.orElse(() => total)
    )
  )
}

interface Scored {
  readonly entry: CatalogPlant
  readonly score: number
}

const byCloseness = Order.combine(
  Order.flip(Order.mapInput(Order.Number, ({ score }: Scored) => score)),
  Order.mapInput(Order.String, ({ entry }: Scored) => entry.name)
)

const candidatesFor = (
  species: string,
  entries: ReadonlyArray<CatalogPlant>
): ReadonlyArray<CatalogPlant> =>
  pipe(
    entries,
    Array.map(
      (entry): Scored => ({
        entry,
        score: closeness(telling(wordsOf(species)), entry),
      })
    ),
    Array.filter(({ score }) => score > 0),
    Array.sort(byCloseness),
    Array.take(MAX_CANDIDATES),
    Array.map(({ entry }) => entry)
  )

/**
 * The entry one of whose names is exactly the species, once both are
 * normalized. Any other species finds no entry, at most candidates.
 */
const matchSpecies = (
  species: string,
  entries: ReadonlyArray<CatalogPlant>
): SpeciesMatch =>
  pipe(
    Array.findFirst(entries, (entry) =>
      Array.findFirst(
        namesOf(entry),
        ({ name }) => normalized(name) === normalized(species)
      ).pipe(Option.map((by) => SpeciesMatch.Found({ entry, by })))
    ),
    Option.getOrElse(() =>
      Array.match(candidatesFor(species, entries), {
        onEmpty: () => SpeciesMatch.NotFound(),
        onNonEmpty: (candidates) => SpeciesMatch.Close({ candidates }),
      })
    )
  )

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

/** The catalog rates the species toxic, while the model said it is safe. */
const overrulesPetSafe = (
  entry: CatalogPlant,
  petSafe: boolean | undefined
): boolean => petSafe === true && !isPetSafe(entry.petToxicityRating)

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
    Predicate.isUndefined(petSafe) || overrulesPetSafe(entry, petSafe)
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
  return [
    `Lily set its care from that entry: ${Array.join(
      [
        ...Array.map(kept, ({ care, days }) => `${care} every ${days} days`),
        'its description, category, light and humidity needs and pet safety',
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
    ...(overrulesPetSafe(entry, petSafe)
      ? [
          'The catalog rates this species toxic to cats and dogs, so Lily kept it marked toxic and did not apply the statement that it is pet safe.',
        ]
      : []),
  ]
}

const notCheckedLine = (failure: CatalogFailure, asked: string): string =>
  Match.value(failure).pipe(
    Match.when(
      'busy',
      () =>
        `The plant catalog is busy, so Lily did not check ${asked} and added the plant by its name, without catalog care. Retry the species in a moment.`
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
    Match.exhaustive
  )

const speciesLines = (
  species: string,
  match: SpeciesMatch,
  wateringDays: number,
  petSafe: boolean | undefined
): ReadonlyArray<string> => {
  const asked = `"${escapeInlineMarkdown(species)}"`
  return SpeciesMatch.$match(match, {
    Found: ({ entry, by }) => [
      `Matched ${entryName(entry)} in the Lily catalog by ${matchedBy(by)}.`,
      ...careLines(entry, wateringDays, petSafe),
    ],
    Close: ({ candidates }) => [
      `No exact catalog match was found for ${asked}, so Lily did not add the plant.`,
      `Close catalog entries: ${Array.join(Array.map(candidates, entryName), ', ')}.`,
      "Ask the user which one this plant is. Then call create_plant again with that entry's exact name as species to add the plant with the entry's care, or without species to add it by its name with your values.",
    ],
    NotFound: () => [
      `No exact catalog match was found for ${asked}, and no catalog entry is close, so Lily added the plant with your values, without catalog care.`,
    ],
    NotChecked: ({ failure }) => [notCheckedLine(failure, asked)],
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

    const lines = Option.match(lookup, {
      onNone: (): ReadonlyArray<string> => [],
      onSome: ({ species, match }) =>
        speciesLines(
          species,
          match,
          params.wateringFrequencyDays,
          params.petSafe
        ),
    })

    if (
      Option.exists(lookup, ({ match }) => SpeciesMatch.$is('Close')(match))
    ) {
      return { text: Array.join(lines, '\n') }
    }

    const plant = yield* apiClient
      .createPlant({
        name: params.name,
        wateringFrequencyDays: params.wateringFrequencyDays,
        luxNeeded: BRIGHT_INDIRECT_LUX,
        petToxicityRating: petToxicity(params.petSafe),
        ...pipe(
          lookup,
          Option.flatMap(({ match }) =>
            SpeciesMatch.$is('Found')(match)
              ? Option.some(match.entry)
              : Option.none()
          ),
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
          ...lines,
        ],
        '\n'
      ),
    }
  }
)
