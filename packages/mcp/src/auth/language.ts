import { LanguageCode } from '@lily/shared'
import { Array, Number, Option, pipe, Schema, String } from 'effect'

const decodeLanguage = Schema.decodeUnknownOption(LanguageCode)

interface Preference {
  readonly tag: string
  readonly weight: number
}

const preferenceOf = (entry: string): Preference => {
  const [tag = '', ...params] = pipe(
    entry,
    String.split(';'),
    Array.map(String.trim)
  )
  const weight = pipe(
    params,
    Array.findFirst(String.startsWith('q=')),
    Option.map(String.slice(2)),
    Option.flatMap(Number.parse),
    Option.getOrElse(() => 1)
  )
  return { tag: String.toLowerCase(tag), weight }
}

/**
 * The language of the sign-in pages for a browser, from its `Accept-Language`.
 * Its first preference picks it with the rule the app applies to its legal
 * links: French when the language tag starts with `fr`, English otherwise.
 */
export const browserLanguage = (
  acceptLanguage: string | undefined
): LanguageCode =>
  pipe(
    Option.fromUndefinedOr(acceptLanguage),
    Option.map(String.split(',')),
    Option.getOrElse((): readonly string[] => []),
    Array.map(preferenceOf),
    Array.filter(({ tag, weight }) => String.isNonEmpty(tag) && weight > 0),
    Array.reduce(Option.none<Preference>(), (best, preference) =>
      Option.match(best, {
        onNone: () => Option.some(preference),
        onSome: (current) =>
          preference.weight > current.weight ? Option.some(preference) : best,
      })
    ),
    Option.match({
      onNone: (): LanguageCode => 'en',
      onSome: ({ tag }): LanguageCode =>
        pipe(tag, String.startsWith('fr')) ? 'fr' : 'en',
    })
  )

/** The language the consent form sent, when it is one Lily speaks. */
export const formLanguage = (
  value: string | null
): Option.Option<LanguageCode> => decodeLanguage(value)
