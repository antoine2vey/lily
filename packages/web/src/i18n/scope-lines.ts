import { LOCALIZED_SCOPE_DESCRIPTIONS } from '@lily/shared/auth/scope-descriptions'
import { Array, Record } from 'effect'

const SEPARATOR = { en: ': ', fr: ' : ' } as const

/** Each scope with what it allows, in the consent page's words. */
export const scopeLines = (language: keyof typeof SEPARATOR) =>
  Array.map(
    Record.toEntries(LOCALIZED_SCOPE_DESCRIPTIONS[language]),
    ([scope, description]) =>
      `${scope}${SEPARATOR[language]}${description.charAt(0).toLowerCase()}${description.slice(1)}`
  )
