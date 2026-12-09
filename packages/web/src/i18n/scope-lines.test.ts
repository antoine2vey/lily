import { describe, expect, test } from 'bun:test'
import { scopeLines } from './scope-lines'

// The scope lists of the /mcp page as written by hand before they came from
// the shared scope descriptions. French puts a no-break space before the colon.
const PAGE_LINES = {
  en: [
    'plants:read: read your plants and rooms, their photos, care schedules and care history, what is due or overdue, and search the plant catalog',
    'plants:write: log a care action, add and edit a plant, look up its species in the plant catalog, and create a room',
    'plants:delete: delete a plant, mark a plant as dead, and delete a care log',
    'photos:write: set the photo of one of your plants, and identify a plant from a photo, which uses one of your monthly plant identifications',
    "knowledge:read: search Lily's plant care knowledge base",
    'account:read: read your profile, your settings, your vacation and your subscription plan',
    'account:write: change your reminder settings and your vacation',
  ],
  fr: [
    'plants:read\u00a0: lire vos plantes et vos pièces, leurs photos, leurs calendriers et leur historique de soins, ce qui est dû ou en retard, et chercher dans le catalogue de plantes',
    'plants:write\u00a0: noter un soin, ajouter et modifier une plante, chercher son espèce dans le catalogue de plantes, et créer une pièce',
    'plants:delete\u00a0: supprimer une plante, la déclarer morte, et supprimer un soin noté',
    'photos:write\u00a0: changer la photo d’une de vos plantes, et identifier une plante à partir d’une photo, ce qui utilise une de vos identifications de plantes du mois',
    'knowledge:read\u00a0: chercher dans la base de connaissances de Lily',
    'account:read\u00a0: lire votre profil, vos réglages, vos vacances et votre abonnement',
    'account:write\u00a0: modifier vos réglages de rappels et vos vacances',
  ],
}

describe('scopeLines', () => {
  test.each(['en', 'fr'] as const)(
    'writes the %s scope list of the /mcp page',
    (language) => {
      expect(scopeLines(language)).toEqual(PAGE_LINES[language])
    }
  )
})
