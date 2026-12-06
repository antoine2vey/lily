import { TOOL_ACCESS, type ToolName } from '@lily/shared/auth/tool-access'
import { Record } from 'effect'

export type { ToolName }

export const TOOL_SCOPES = Record.map(TOOL_ACCESS, ({ scope }) => scope)
