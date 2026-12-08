import { LanguageCode } from '@lily/shared'
import { Array, Match, Number, Option, pipe, Schema, String } from 'effect'
import { HttpServerResponse } from 'effect/http'

const decodeLanguage = Schema.decodeUnknownOption(LanguageCode)

interface Preference {
  readonly primary: string
  readonly weight: number
}

// RFC 9110 sections 12.4.2 and 12.5.4: a language range or `*`, and a
// weight from 0 to 1 with at most three decimals
const LANGUAGE_RANGE = /^(?:[a-z]{1,8}(?:-[a-z0-9]{1,8})*|\*)$/i
const WEIGHT = /^q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/i

const weightOf = (params: ReadonlyArray<string>): Option.Option<number> =>
  Match.value(params.length).pipe(
    Match.when(0, () => Option.some(1)),
    Match.when(1, () =>
      pipe(
        Array.head(params),
        Option.flatMap(String.match(WEIGHT)),
        Option.flatMap(Array.get(1)),
        Option.flatMap(Number.parse)
      )
    ),
    Match.orElse(() => Option.none())
  )

/** One entry of the header, or none when it is malformed. */
const preferenceOf = (entry: string): Option.Option<Preference> => {
  const [range = '', ...params] = pipe(
    entry,
    String.split(';'),
    Array.map(String.trim)
  )
  return pipe(
    Option.liftPredicate(range, (tag) => LANGUAGE_RANGE.test(tag)),
    Option.flatMap((tag) =>
      Option.map(weightOf(params), (weight) => ({
        primary: pipe(
          tag,
          String.toLowerCase,
          String.split('-'),
          Array.headNonEmpty
        ),
        weight,
      }))
    )
  )
}

/**
 * The language of the sign-in pages for a browser, from its `Accept-Language`.
 * The entry with the highest weight picks it, the first one on a tie, with
 * the rule the app applies to its legal links: French when its primary
 * language subtag is `fr`, English otherwise. A malformed entry is ignored.
 */
export const browserLanguage = (
  acceptLanguage: string | undefined
): LanguageCode =>
  pipe(
    Option.fromUndefinedOr(acceptLanguage),
    Option.map(String.split(',')),
    Option.getOrElse((): readonly string[] => []),
    Array.map(preferenceOf),
    Array.getSomes,
    Array.filter(({ weight }) => weight > 0),
    Array.reduce(Option.none<Preference>(), (best, preference) =>
      Option.match(best, {
        onNone: () => Option.some(preference),
        onSome: (current) =>
          preference.weight > current.weight ? Option.some(preference) : best,
      })
    ),
    Option.match({
      onNone: (): LanguageCode => 'en',
      onSome: ({ primary }): LanguageCode => (primary === 'fr' ? 'fr' : 'en'),
    })
  )

/** The language the consent form sent, when it is one Lily speaks. */
export const formLanguage = (
  value: string | null
): Option.Option<LanguageCode> => decodeLanguage(value)

const listsLanguage = (vary: string) =>
  pipe(
    vary,
    String.split(','),
    Array.map((field) => String.toLowerCase(String.trim(field))),
    Array.some((field) => field === 'accept-language' || field === '*')
  )

/**
 * Marks a response written in the language `browserLanguage` picked, so a
 * cache keeps one copy per `Accept-Language`, beside whatever else it already
 * varies with.
 */
export const variesWithLanguage = (
  response: HttpServerResponse.HttpServerResponse
) =>
  Option.match(Option.fromUndefinedOr(response.headers.vary), {
    onNone: () =>
      HttpServerResponse.setHeader(response, 'Vary', 'Accept-Language'),
    onSome: (vary) =>
      listsLanguage(vary)
        ? response
        : HttpServerResponse.setHeader(
            response,
            'Vary',
            `${vary}, Accept-Language`
          ),
  })
