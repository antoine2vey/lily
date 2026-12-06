import {
  AskPlantQuestion,
  CarePlant,
  CreatePlant,
  GetCareTasks,
  GetOverduePlants,
  GetPlantDetails,
  ListPlants,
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
} as const satisfies Record<string, Scope>

export type ToolName = keyof typeof TOOL_SCOPES
