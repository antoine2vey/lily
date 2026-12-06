import { Record, Schema } from 'effect'
import { SCOPE_DESCRIPTIONS } from './scope-descriptions'

export {
  LOCALIZED_SCOPE_DESCRIPTIONS,
  SCOPE_DESCRIPTIONS,
} from './scope-descriptions'

export const SCOPES_SUPPORTED: readonly (keyof typeof SCOPE_DESCRIPTIONS)[] =
  Record.keys(SCOPE_DESCRIPTIONS)

export const Scope = Schema.Literals(SCOPES_SUPPORTED)
export type Scope = typeof Scope.Type
