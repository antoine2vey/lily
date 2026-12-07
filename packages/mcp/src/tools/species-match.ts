import type { CatalogPlant, LanguageCode } from '@lily/shared'
import { CATALOG } from '@lily/shared/plant-catalog'
import {
  Array,
  Data,
  Match,
  Option,
  Order,
  Predicate,
  pipe,
  Record,
  String,
} from 'effect'

const MAX_CANDIDATES = 5

/**
 * A name the catalog holds for an entry: its scientific name, the common name
 * the API serves in the user's language, or the common name in a language.
 */
export interface CatalogName {
  readonly name: string
  readonly kind: 'scientific' | 'common' | LanguageCode
}

export type CatalogFailure = 'busy' | 'refused' | 'unreachable' | 'empty'

/**
 * What the catalog says about a species. Only `Close` adds no plant: the
 * model asks the user which entry it is, then calls again.
 */
export type SpeciesMatch = Data.TaggedEnum<{
  Found: { readonly entry: CatalogPlant; readonly by: CatalogName }
  Close: { readonly candidates: Array.NonEmptyReadonlyArray<CatalogPlant> }
  NotFound: {}
  NotChecked: { readonly failure: CatalogFailure }
}>

export const SpeciesMatch = Data.taggedEnum<SpeciesMatch>()

/** The words of a name without case, accents or punctuation. */
const wordsOf = (text: string): ReadonlyArray<string> =>
  pipe(
    text,
    String.normalize('NFKD'),
    String.replaceAll(/\p{M}/gu, ''),
    String.toLowerCase,
    String.replaceAll('œ', 'oe'),
    String.split(/[^\p{L}\p{N}]+/u),
    Array.filter(String.isNonEmpty)
  )

const normalized = (text: string): string => Array.join(wordsOf(text), ' ')

/** Words of catalog names that tell no species apart. */
const GENERIC_WORDS: ReadonlyArray<string> = [
  'plant',
  'plante',
  'of',
  'de',
  'var',
]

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

const scientificNameOf = (entry: CatalogPlant): ReadonlyArray<CatalogName> =>
  Option.toArray(
    Option.map(
      Option.fromNullishOr(entry.scientificName),
      (name): CatalogName => ({ name, kind: 'scientific' })
    )
  )

/** Every name of an entry, the scientific name first. */
const namesOf = (entry: CatalogPlant): ReadonlyArray<CatalogName> => [
  ...scientificNameOf(entry),
  { name: entry.name, kind: 'common' },
  ...translationsOf(entry),
]

const named = (
  names: ReadonlyArray<CatalogName>,
  text: string
): Option.Option<CatalogName> =>
  Array.findFirst(names, ({ name }) => {
    const written = normalized(name)
    return String.isNonEmpty(written) && written === normalized(text)
  })

/** "Monstera deliciosa 'Thai Constellation'": a binomial, then a cultivar. */
const CULTIVAR_OF_BINOMIAL = /^\s*(\S+\s+\S+)\s+['‘’"“”][^'‘’"“”]+['‘’"“”]\s*$/u

/** "Rosemary (Salvia rosmarinus)", as a candidate line prints an entry. */
const NAME_WITH_ANOTHER = /^([^()]+)\(([^()]+)\)[^\p{L}\p{N}]*$/u

const CANDIDATE_LINE = /^([\s\S]*?)\bspecies\s+`([^`]+)`[^\p{L}\p{N}]*$/iu

const groups = (
  pattern: RegExp,
  species: string
): Option.Option<ReadonlyArray<string>> =>
  Option.map(String.match(pattern)(species), Array.drop(1))

const writtenName = (
  species: string,
  entry: CatalogPlant
): Option.Option<CatalogName> =>
  Option.firstSomeOf([
    named(namesOf(entry), species),
    Option.flatMap(
      groups(NAME_WITH_ANOTHER, species),
      ([one = '', other = '']) =>
        Option.isSome(named(namesOf(entry), one))
          ? named(namesOf(entry), other)
          : Option.none()
    ),
    Option.flatMap(groups(CULTIVAR_OF_BINOMIAL, species), ([binomial = '']) =>
      named(scientificNameOf(entry), binomial)
    ),
  ])

/**
 * The name by which the species is exactly this entry: one of its names, its
 * scientific name followed by a quoted cultivar, two of its names written as
 * "one (other)", or a candidate line printed for it.
 */
const exactName = (
  species: string,
  entry: CatalogPlant
): Option.Option<CatalogName> =>
  Option.firstSomeOf([
    writtenName(species, entry),
    Option.flatMap(
      groups(CANDIDATE_LINE, species),
      ([printed = '', sent = '']) =>
        String.isEmpty(normalized(printed)) ||
        Option.isSome(writtenName(printed, entry))
          ? named(namesOf(entry), sent)
          : Option.none()
    ),
  ])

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
 * The entry the species names exactly, ignoring case, accents and
 * punctuation. Any other species finds no entry, at most candidates.
 */
export const matchSpecies = (
  species: string,
  entries: ReadonlyArray<CatalogPlant>
): SpeciesMatch =>
  Array.match(entries, {
    onEmpty: () => SpeciesMatch.NotChecked({ failure: 'empty' }),
    onNonEmpty: (all) =>
      pipe(
        Array.findFirst(all, (entry) =>
          Option.map(exactName(species, entry), (by) =>
            SpeciesMatch.Found({ entry, by })
          )
        ),
        Option.getOrElse(() =>
          Array.match(candidatesFor(species, all), {
            onEmpty: () => SpeciesMatch.NotFound(),
            onNonEmpty: (candidates) => SpeciesMatch.Close({ candidates }),
          })
        )
      ),
  })
