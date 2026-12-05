import { Array, Option, pipe, Record, String } from 'effect'

export const SCOPE_DESCRIPTIONS = {
  'plants:read':
    'Read your plants, their care schedules and what is due or overdue',
  'plants:write': 'Log a care action and add a plant',
  'knowledge:read': "Search Lily's plant care knowledge base",
} as const

export type Scope = keyof typeof SCOPE_DESCRIPTIONS

export const SCOPES_SUPPORTED: readonly Scope[] =
  Record.keys(SCOPE_DESCRIPTIONS)

const isScope = (scope: string): scope is Scope =>
  Array.contains(SCOPES_SUPPORTED, scope)

/**
 * Scopes to bind to an authorization from the request's `scope` parameter.
 * No scope requested grants every supported scope (RFC 6749 §3.3); any
 * unsupported scope rejects the request (`None`).
 */
export const grantScopes = (
  requested: string | null
): Option.Option<readonly Scope[]> => {
  const scopes = pipe(
    Option.fromNullishOr(requested),
    Option.map(String.split(' ')),
    Option.getOrElse((): readonly string[] => []),
    Array.filter(String.isNonEmpty)
  )
  if (Array.isReadonlyArrayEmpty(scopes)) {
    return Option.some(SCOPES_SUPPORTED)
  }
  return Array.every(scopes, isScope)
    ? Option.some(Array.dedupe(scopes))
    : Option.none()
}
