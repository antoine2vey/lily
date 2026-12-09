import type { Array } from 'effect'
import type { Scope } from './scopes'

/**
 * Every API endpoint a tool of the MCP server calls, by the
 * `<group>.<endpoint>` name of its `ENDPOINT_SCOPES` row in `@lily/api`,
 * with its method and its path after `API_PREFIX`.
 */
export const MCP_ENDPOINTS = {
  'plants.getPlants': 'GET /plants',
  'plants.getPlant': 'GET /plants/:id',
  'plants.createPlant': 'POST /plants',
  'plants.updatePlant': 'PUT /plants/:id',
  'plants.deletePlant': 'DELETE /plants/:id',
  'plants.markPlantDead': 'POST /plants/:id/death',
  'plants.carePlant': 'POST /plants/:id/care',
  'careLogs.getCareLogs': 'GET /plants/:plantId/logs',
  'careLogs.deleteCareLog': 'DELETE /plants/:plantId/logs/:logId',
  'careLogs.getRecentActivities': 'GET /care-logs/recent',
  'careTasks.getCareTasks': 'GET /care-tasks',
  'knowledge.queryKnowledge': 'POST /knowledge/query',
  'rooms.getRooms': 'GET /rooms',
  'rooms.createRoom': 'POST /rooms',
  'plantCatalog.getPlantCatalog': 'GET /plant-catalog',
  'vacation.getVacation': 'GET /vacation',
  'vacation.setVacation': 'PUT /vacation',
  'vacation.cancelVacation': 'DELETE /vacation',
  'users.getUserSettings': 'GET /users/settings',
  'users.updateUserSettings': 'PUT /users/settings',
  'subscriptions.getCurrentSubscription': 'GET /subscriptions/current',
  'plants.aiIdentify': 'POST /plants/ai-identify',
  'plants.setPlantImage': 'PUT /plants/:id/image',
} as const

export type McpEndpoint = keyof typeof MCP_ENDPOINTS

/**
 * Each tool of the MCP server, by name: the scope a connection needs to call
 * it, and every endpoint it calls. A connection's API session carries only
 * its scopes, so each of those endpoints needs the tool's scope in its
 * `ENDPOINT_SCOPES` row. A test in `@lily/mcp` fails on a call a tool makes
 * outside its endpoints, and a test in `@lily/api` fails on an endpoint whose
 * row does not open to the tool's scope.
 */
export const TOOL_ACCESS = {
  list_plants: { scope: 'plants:read', endpoints: ['plants.getPlants'] },
  get_plant_details: {
    scope: 'plants:read',
    endpoints: ['plants.getPlant', 'careLogs.getCareLogs'],
  },
  get_care_tasks: {
    scope: 'plants:read',
    endpoints: ['careTasks.getCareTasks'],
  },
  get_overdue_plants: { scope: 'plants:read', endpoints: ['plants.getPlants'] },
  care_plant: { scope: 'plants:write', endpoints: ['plants.carePlant'] },
  create_plant: {
    scope: 'plants:write',
    endpoints: ['plants.createPlant', 'plantCatalog.getPlantCatalog'],
  },
  ask_plant_question: {
    scope: 'knowledge:read',
    endpoints: ['knowledge.queryKnowledge'],
  },
  list_rooms: { scope: 'plants:read', endpoints: ['rooms.getRooms'] },
  get_care_history: {
    scope: 'plants:read',
    endpoints: ['careLogs.getCareLogs', 'careLogs.getRecentActivities'],
  },
  search_plant_catalog: {
    scope: 'plants:read',
    endpoints: ['plantCatalog.getPlantCatalog'],
  },
  get_vacation: { scope: 'account:read', endpoints: ['vacation.getVacation'] },
  get_account: {
    scope: 'account:read',
    endpoints: [
      'users.getUserSettings',
      'subscriptions.getCurrentSubscription',
    ],
  },
  update_plant: { scope: 'plants:write', endpoints: ['plants.updatePlant'] },
  create_room: { scope: 'plants:write', endpoints: ['rooms.createRoom'] },
  set_vacation: {
    scope: 'account:write',
    endpoints: ['vacation.setVacation', 'vacation.cancelVacation'],
  },
  update_reminders: {
    scope: 'account:write',
    endpoints: ['users.updateUserSettings'],
  },
  mark_plant_dead: {
    scope: 'plants:delete',
    endpoints: ['plants.markPlantDead'],
  },
  undo_care_log: {
    scope: 'plants:delete',
    endpoints: ['careLogs.deleteCareLog'],
  },
  delete_plant: { scope: 'plants:delete', endpoints: ['plants.deletePlant'] },
  identify_plant: { scope: 'photos:write', endpoints: ['plants.aiIdentify'] },
  set_plant_photo: {
    scope: 'photos:write',
    endpoints: ['plants.setPlantImage'],
  },
} as const satisfies Record<
  string,
  {
    readonly scope: Scope
    readonly endpoints: Array.NonEmptyReadonlyArray<McpEndpoint>
  }
>

export type ToolName = keyof typeof TOOL_ACCESS

/**
 * Each resource of the MCP server that reads the API, by its name in the
 * server's resource registry, in the shape of `TOOL_ACCESS`. The registry
 * reads the scope from here, and the same test in `@lily/api` checks the
 * rows of its endpoints.
 */
export const RESOURCE_ACCESS = {
  'care-schedule': {
    scope: 'plants:read',
    endpoints: ['careTasks.getCareTasks'],
  },
  plant: { scope: 'plants:read', endpoints: ['plants.getPlant'] },
} as const satisfies Record<
  string,
  {
    readonly scope: Scope
    readonly endpoints: Array.NonEmptyReadonlyArray<McpEndpoint>
  }
>

export type ApiResourceName = keyof typeof RESOURCE_ACCESS
