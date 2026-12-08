import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import { ToolsLayer } from '@lily/mcp/tools/handlers'
import { Array, Effect, Layer, Record } from 'effect'
import { McpServer } from 'effect/ai'
import { describe, expect, it } from 'vitest'

const registeredTools = Effect.gen(function* () {
  const server = yield* McpServer.McpServer
  return Array.map(server.tools, ({ tool }) => tool)
}).pipe(
  Effect.provide(
    ToolsLayer.pipe(
      Layer.provideMerge(McpServer.McpServer.layer),
      Layer.provide(createMockApiClient())
    )
  )
)

const needs = (scope: string) => ({
  securitySchemes: [{ type: 'oauth2', scopes: [scope] }],
})

const widgetMeta = (uri: string, scope: string) => ({
  ui: { resourceUri: uri },
  'openai/outputTemplate': uri,
  ...needs(scope),
})

describe('ToolsLayer', () => {
  it('lists every tool with its scope, and widget tools with the _meta ChatGPT needs to render them', async () => {
    const tools = await Effect.runPromise(registeredTools)
    const metaByName = Record.fromEntries(
      Array.map(tools, (tool) => [tool.name, tool._meta])
    )

    expect(metaByName).toEqual({
      list_plants: widgetMeta('ui://widget/plant-list', 'plants:read'),
      get_plant_details: widgetMeta('ui://widget/plant-details', 'plants:read'),
      get_care_tasks: widgetMeta('ui://widget/care-tasks', 'plants:read'),
      get_overdue_plants: widgetMeta('ui://widget/care-tasks', 'plants:read'),
      care_plant: widgetMeta('ui://widget/care-feedback', 'plants:write'),
      create_plant: needs('plants:write'),
      ask_plant_question: needs('knowledge:read'),
      list_rooms: needs('plants:read'),
      get_care_history: needs('plants:read'),
      search_plant_catalog: needs('plants:read'),
      get_vacation: needs('account:read'),
      get_account: needs('account:read'),
      update_plant: needs('plants:write'),
      create_room: needs('plants:write'),
      set_vacation: needs('account:write'),
      update_reminders: needs('account:write'),
      mark_plant_dead: needs('plants:delete'),
      undo_care_log: needs('plants:delete'),
      delete_plant: needs('plants:delete'),
      identify_plant: {
        'openai/fileParams': ['image'],
        ...needs('photos:write'),
      },
      set_plant_photo: {
        'openai/fileParams': ['image'],
        ...needs('photos:write'),
      },
    })
  })

  it('emits closed object input schemas', async () => {
    const tools = await Effect.runPromise(registeredTools)

    for (const tool of tools) {
      expect(tool.inputSchema).toMatchObject({
        type: 'object',
        additionalProperties: false,
      })
    }
  })
})
