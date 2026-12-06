import type { LanguageCode } from '../user/schema'

/**
 * What each scope lets a connection do. The keys are the scopes Lily
 * supports. The consent page, the OpenAPI document and the /mcp page of the
 * website all read this text, so it holds no Effect import: the website
 * bundles it as plain data.
 */
export const SCOPE_DESCRIPTIONS = {
  'plants:read':
    'Read your plants and rooms, their photos, care schedules and care history, what is due or overdue, and search the plant catalog',
  'plants:write':
    'Log a care action, add and edit a plant, look up its species in the plant catalog, and create a room',
  'plants:delete':
    'Delete a plant, mark a plant as dead, and delete a care log',
  'photos:write':
    'Scan and identify plants from photos and upload plant photos, which uses your scan quota',
  'knowledge:read': "Search Lily's plant care knowledge base",
  'account:read':
    'Read your profile, your settings, your vacation and your subscription plan',
  'account:write': 'Change your reminder settings and your vacation',
} as const

type ScopeDescriptions = {
  readonly [S in keyof typeof SCOPE_DESCRIPTIONS]: string
}

/** `SCOPE_DESCRIPTIONS` in each language a Lily account can use. */
export const LOCALIZED_SCOPE_DESCRIPTIONS: {
  readonly [L in LanguageCode]: ScopeDescriptions
} = {
  en: SCOPE_DESCRIPTIONS,
  fr: {
    'plants:read':
      'Lire vos plantes et vos pièces, leurs photos, leurs calendriers et leur historique de soins, ce qui est dû ou en retard, et chercher dans le catalogue de plantes',
    'plants:write':
      'Noter un soin, ajouter et modifier une plante, chercher son espèce dans le catalogue de plantes, et créer une pièce',
    'plants:delete':
      'Supprimer une plante, la déclarer morte, et supprimer un soin noté',
    'photos:write':
      'Scanner et identifier des plantes en photo et ajouter des photos de plantes, ce qui compte dans votre quota de scans',
    'knowledge:read': 'Chercher dans la base de connaissances de Lily',
    'account:read':
      'Lire votre profil, vos réglages, vos vacances et votre abonnement',
    'account:write': 'Modifier vos réglages de rappels et vos vacances',
  },
}
