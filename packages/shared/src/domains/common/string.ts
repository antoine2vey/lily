import { String as EffectString, Option, pipe, Schema } from 'effect'

/**
 * Trim a string and collapse whitespace-only / empty / nullish values to
 * `null`. Returns the trimmed string when at least one non-whitespace
 * character remains.
 *
 * Why: write-paths that accept optional user-supplied names (OAuth full
 * names, profile-edit fields) need a single shared rule for "what counts as
 * a meaningful value" — without this helper, every endpoint reinvents the
 * same Option pipeline.
 */
export const trimAndNullify = (
  value: string | null | undefined
): string | null =>
  pipe(
    Option.fromNullishOr(value),
    Option.map(EffectString.trim),
    Option.filter((s) => s.length > 0),
    Option.getOrElse<string | null>(() => null)
  )

const isNotBlank = Schema.makeFilter(
  (text: string) =>
    EffectString.isNonEmpty(EffectString.trim(text)) ||
    'Pass at least one character that is not a space'
)

/** A name a person types: not blank, and at most `maxLength` characters. */
export const TypedName = (maxLength: number) =>
  Schema.String.check(isNotBlank, Schema.isMaxLength(maxLength))

/** Free text a person types, which may be empty: at most `maxLength` characters. */
export const TypedText = (maxLength: number) =>
  Schema.String.check(Schema.isMaxLength(maxLength))
