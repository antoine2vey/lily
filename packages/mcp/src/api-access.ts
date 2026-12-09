import type { IApiClient } from '@lily/mcp/api-client'
import {
  type McpEndpoint,
  RESOURCE_ACCESS,
  TOOL_ACCESS,
} from '@lily/shared/auth/tool-access'
import { Context } from 'effect'

/** The method of `IApiClient` that calls each endpoint of `MCP_ENDPOINTS`. */
export const CLIENT_METHODS = {
  'plants.getPlants': 'listPlants',
  'plants.getPlant': 'getPlant',
  'plants.createPlant': 'createPlant',
  'plants.carePlant': 'carePlant',
  'careLogs.getCareLogs': 'getCareLogs',
  'careLogs.getRecentActivities': 'getRecentActivities',
  'careTasks.getCareTasks': 'getCareTasks',
  'knowledge.queryKnowledge': 'queryKnowledge',
  'rooms.getRooms': 'getRooms',
  'plantCatalog.getPlantCatalog': 'searchPlantCatalog',
  'vacation.getVacation': 'getVacation',
  'users.getUserSettings': 'getUserSettings',
  'subscriptions.getCurrentSubscription': 'getSubscription',
  'plants.updatePlant': 'updatePlant',
  'plants.deletePlant': 'deletePlant',
  'plants.markPlantDead': 'markPlantDead',
  'careLogs.deleteCareLog': 'deleteCareLog',
  'rooms.createRoom': 'createRoom',
  'vacation.setVacation': 'setVacation',
  'vacation.cancelVacation': 'cancelVacation',
  'users.updateUserSettings': 'updateReminders',
  'plants.aiIdentify': 'identifyPlant',
  'plants.setPlantImage': 'setPlantImage',
} as const satisfies { readonly [E in McpEndpoint]: keyof IApiClient }

export const API_ACCESS = { ...TOOL_ACCESS, ...RESOURCE_ACCESS }

/** A tool or a resource that reads the API. */
export type AccessName = keyof typeof API_ACCESS

/** The methods of the API client that call the endpoints of `N`'s entry. */
export type ClientFor<N extends AccessName> = Pick<
  IApiClient,
  (typeof CLIENT_METHODS)[(typeof API_ACCESS)[N]['endpoints'][number]]
>

export interface ApiAccess<N extends AccessName> {
  readonly name: N
}

/**
 * The API client of one tool or resource, narrowed to the endpoints of its
 * `TOOL_ACCESS` or `RESOURCE_ACCESS` entry. A handler reads the API only
 * through this service, so `tsc` rejects a call outside the entry on any
 * branch.
 */
export const clientFor = <N extends AccessName>(name: N) =>
  Context.Service<ApiAccess<N>, ClientFor<N>>(`@lily/mcp/ClientFor/${name}`)
