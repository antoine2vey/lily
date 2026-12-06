import { LOCALIZED_SCOPE_DESCRIPTIONS } from '@lily/shared/auth/scope-descriptions'
import { Array, Record } from 'effect'

const SEPARATOR = { en: ': ', fr: ' : ' } as const

/**
 * Each scope with what it allows, as the /mcp page lists them. The text is
 * the consent page's, from `@lily/shared`, so the two never drift. Effect's
 * `String` module stays out, because every page loads the i18n chunk.
 */
export const scopeLines = (language: keyof typeof SEPARATOR) =>
  Array.map(
    Record.toEntries(LOCALIZED_SCOPE_DESCRIPTIONS[language]),
    ([scope, description]) =>
      `${scope}${SEPARATOR[language]}${description.charAt(0).toLowerCase()}${description.slice(1)}`
  )
