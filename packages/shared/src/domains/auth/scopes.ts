import { Record, Schema } from 'effect'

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

export const SCOPES_SUPPORTED: readonly (keyof typeof SCOPE_DESCRIPTIONS)[] =
  Record.keys(SCOPE_DESCRIPTIONS)

export const Scope = Schema.Literals(SCOPES_SUPPORTED)
export type Scope = typeof Scope.Type
