import type { Scope } from '@lily/shared/auth'
import { Array, Option, pipe, Record, String } from 'effect'

/** The scope a resource needs, by the scheme of its URI. A widget template (`ui:`) needs none. */
export const RESOURCE_SCOPES = {
  'plant:': 'plants:read',
  'care-schedule:': 'plants:read',
} as const satisfies Record<string, Scope>

export const resourceScope = (uri: string): Option.Option<Scope> =>
  pipe(
    Record.toEntries(RESOURCE_SCOPES),
    Array.findFirst(([scheme]) => pipe(uri, String.startsWith(`${scheme}//`))),
    Option.map(([, scope]) => scope)
  )
