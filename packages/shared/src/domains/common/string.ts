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

/**
 * Free text a Postgres `text` column stores. Postgres refuses U+0000 in text,
 * so a write that carried it failed in the database with a 500. Every caller
 * gets this bound; it holds only what the database needs.
 */
export const StoredText = Schema.String.check(
  Schema.makeFilter(
    (text: string) =>
      !EffectString.includes('\u0000')(text) ||
      'Text cannot contain the NUL character (U+0000)'
  )
)
