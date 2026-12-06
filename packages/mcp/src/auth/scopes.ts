import { SCOPES_SUPPORTED, Scope } from '@lily/shared/auth'
import { Array, Option, pipe, Schema, String } from 'effect'

const isScope = Schema.is(Scope)

/**
 * Scopes to bind to an authorization from the request's `scope` parameter.
 * No scope requested grants every supported scope (RFC 6749 §3.3); any
 * unsupported scope rejects the request (`None`).
 */
export const grantScopes = (
  requested: string | null
): Option.Option<Array.NonEmptyReadonlyArray<Scope>> => {
  const named = pipe(
    Option.fromNullishOr(requested),
    Option.map(String.split(' ')),
    Option.getOrElse((): readonly string[] => []),
    Array.filter(String.isNonEmpty)
  )
  const scopes = Array.isReadonlyArrayEmpty(named) ? SCOPES_SUPPORTED : named
  return Array.every(scopes, isScope)
    ? Array.match(Array.dedupe(scopes), {
        onEmpty: () => Option.none(),
        onNonEmpty: Option.some,
      })
    : Option.none()
}
