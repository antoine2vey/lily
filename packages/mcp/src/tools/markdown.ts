import type { PlantOwnershipFields } from '@lily/mcp/widgets/mappers'
import { Array, Match, Option, pipe, String } from 'effect'

const LINE_BREAKS = /[\n\v\f\r\u0085\u2028\u2029]+/g

export const escapeInlineMarkdown = (text: string): string =>
  pipe(
    text,
    String.replaceAll(LINE_BREAKS, ' '),
    String.replaceAll(/[\\`*_[\]()#<>|~]/g, '\\$&')
  )

const longestBacktickRun = (text: string): number =>
  pipe(
    text,
    String.match(/`+/g),
    Option.map(
      Array.reduce(0, (longest, run) => Math.max(longest, run.length))
    ),
    Option.getOrElse(() => 0)
  )

export const isBlank = (text: string): boolean =>
  String.isEmpty(String.trim(String.replaceAll(LINE_BREAKS, ' ')(text)))

/**
 * An identifier, such as an email or a username, as a code span. Markdown
 * escapes would reach a model that reads the raw text as part of the value,
 * so `a_b` would come back as `a\_b`. A code span shows every character as
 * it is, and its fence is longer than any run of backticks in the value.
 * A blank value has no code span, so it reads "not set".
 */
export const inlineCode = (text: string): string => {
  if (isBlank(text)) return 'not set'
  const flat = String.replaceAll(LINE_BREAKS, ' ')(text)
  const fence = String.repeat(longestBacktickRun(flat) + 1)('`')
  const pad =
    String.startsWith('`')(flat) ||
    String.endsWith('`')(flat) ||
    (String.startsWith(' ')(flat) && String.endsWith(' ')(flat))
      ? ' '
      : ''
  return `${fence}${pad}${flat}${pad}${fence}`
}

export const ownershipText = (
  plant: PlantOwnershipFields
): Option.Option<string> =>
  pipe(
    Match.value(plant.ownership),
    Match.when('owned', () => Option.none()),
    Match.when('caretaking', () =>
      Option.some(
        `Caretaking for ${pipe(
          Option.fromNullishOr(plant.ownerName),
          Option.filter((name) => !isBlank(name)),
          Option.match({ onNone: () => 'someone', onSome: inlineCode })
        )}`
      )
    ),
    Match.when('canopy', () =>
      Option.map(
        Option.fromNullishOr(plant.canopy),
        (canopy) => `Canopy: ${escapeInlineMarkdown(canopy.name)}`
      )
    ),
    Match.exhaustive
  )

export const ownershipSuffix = (plant: PlantOwnershipFields): string =>
  pipe(
    ownershipText(plant),
    Option.map((text) => ` | ${text}`),
    Option.getOrElse(() => '')
  )
