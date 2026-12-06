import {
  AskPlantQuestion,
  CarePlant,
  CreatePlant,
  GetAccount,
  GetCareHistory,
  GetCareTasks,
  GetOverduePlants,
  GetPlantDetails,
  GetVacation,
  ListPlants,
  ListRooms,
  SearchPlantCatalog,
} from '@lily/mcp/tools/definitions'
import type { Scope } from '@lily/shared/auth'

export const TOOL_SCOPES = {
  [ListPlants.name]: 'plants:read',
  [GetPlantDetails.name]: 'plants:read',
  [GetCareTasks.name]: 'plants:read',
  [GetOverduePlants.name]: 'plants:read',
  [CarePlant.name]: 'plants:write',
  [CreatePlant.name]: 'plants:write',
  [AskPlantQuestion.name]: 'knowledge:read',
  [ListRooms.name]: 'plants:read',
  [GetCareHistory.name]: 'plants:read',
  [SearchPlantCatalog.name]: 'plants:read',
  [GetVacation.name]: 'account:read',
  [GetAccount.name]: 'account:read',
} as const satisfies Record<string, Scope>

export type ToolName = keyof typeof TOOL_SCOPES
