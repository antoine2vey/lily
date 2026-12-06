import type { OAuthError } from '@lily/mcp/auth/oauth-service'
import type { LanguageCode } from '@lily/shared'
import { Match } from 'effect'

/**
 * What the consent page and its form say when Lily refuses to start a
 * connection, in each language of the page.
 */
export const REFUSALS = {
  en: {
    heading: 'Cannot connect to Lily',
    invalidRequest: 'The app sent a connection request Lily cannot accept.',
    invalidClient: 'Lily does not know this app.',
    invalidScope: 'The app asked for a permission Lily does not grant.',
    tooManyFetches:
      'Too many connections were started from this network. Try again later.',
    failed: 'Something went wrong.',
  },
  fr: {
    heading: 'Connexion à Lily impossible',
    invalidRequest:
      'L’app a envoyé une demande de connexion que Lily ne peut pas accepter.',
    invalidClient: 'Lily ne connaît pas cette app.',
    invalidScope: 'L’app a demandé une autorisation que Lily n’accorde pas.',
    tooManyFetches:
      'Trop de connexions ont été lancées depuis ce réseau. Réessayez plus tard.',
    failed: 'Une erreur est survenue.',
  },
} satisfies Record<LanguageCode, unknown>

/** Why Lily refused the request an app sent, for the person who opened it. */
export const refusalOf = (language: LanguageCode, { error }: OAuthError) =>
  Match.value(error).pipe(
    Match.when('invalid_client', () => REFUSALS[language].invalidClient),
    Match.when('invalid_scope', () => REFUSALS[language].invalidScope),
    Match.orElse(() => REFUSALS[language].invalidRequest)
  )
