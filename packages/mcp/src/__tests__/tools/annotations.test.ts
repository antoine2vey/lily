import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import { EVERY_FEATURE_CLIENT } from '@lily/mcp/__tests__/mocks/call-tool'
import { OAuthRepository } from '@lily/mcp/auth/oauth-repository'
import { OAuthService } from '@lily/mcp/auth/oauth-service'
import { ToolsLayer } from '@lily/mcp/tools/handlers'
import { TOOL_SCOPES } from '@lily/mcp/tools/scopes'
import { Array, Layer, Option, Order, Record } from 'effect'
import { McpProtocol, McpServer } from 'effect/ai'
import { HttpRouter } from 'effect/http'
import { afterAll, describe, expect, it } from 'vitest'

const { handler, dispose } = HttpRouter.toWebHandler(
  ToolsLayer.pipe(
    Layer.provideMerge(
      McpServer.layerHttp({
        name: 'lily-test',
        version: '1.0.0',
        path: '/mcp',
        protocols: [McpProtocol.v2025_06_18],
      })
    ),
    Layer.provide(
      Layer.mergeAll(
        createMockApiClient(),
        Layer.mock(OAuthService)({}),
        Layer.mock(OAuthRepository)({})
      )
    )
  ),
  { disableLogger: true }
)

afterAll(dispose)

const rpc = (body: object, sessionId?: string) =>
  handler(
    new Request('http://test.local/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(sessionId === undefined ? {} : { 'mcp-session-id': sessionId }),
      },
      body: JSON.stringify({ jsonrpc: '2.0', ...body }),
    })
  )

const listTools = async () => {
  const init = await rpc({
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: EVERY_FEATURE_CLIENT,
    },
  })
  expect(init.status).toBe(200)
  const sessionId = Option.getOrUndefined(
    Option.fromNullishOr(init.headers.get('mcp-session-id'))
  )
  await rpc({ method: 'notifications/initialized' }, sessionId)
  const response = await rpc({ id: 2, method: 'tools/list' }, sessionId)
  expect(response.status).toBe(200)
  const { result } = (await response.json()) as {
    result: {
      tools: ReadonlyArray<{
        name: string
        title?: string
        description?: string
        annotations?: Record<string, unknown>
      }>
    }
  }
  return result.tools
}

const read = (title: string) => ({
  title,
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
})

const add = (title: string) => ({
  title,
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
})

const change = (title: string) => ({
  title,
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
})

const remove = (title: string) => ({
  title,
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
})

describe('tools/list annotations', () => {
  it('gives every tool a title and all four hints', async () => {
    const tools = await listTools()

    expect(
      Record.fromEntries(
        Array.map(tools, (tool) => [tool.name, tool.annotations])
      )
    ).toEqual({
      list_plants: read('List plants'),
      get_plant_details: read('Get plant details'),
      get_care_tasks: read('Get care tasks'),
      get_overdue_plants: read('Get overdue plants'),
      care_plant: add('Log plant care'),
      create_plant: add('Add a plant'),
      ask_plant_question: read('Ask a plant care question'),
      list_rooms: read('List rooms'),
      get_care_history: read('Get care history'),
      search_plant_catalog: read('Search the plant catalog'),
      get_vacation: read('Get vacation'),
      get_account: read('Get account'),
      update_plant: change('Change a plant'),
      create_room: add('Create a room'),
      set_vacation: change('Set vacation'),
      update_reminders: change('Change reminders'),
      mark_plant_dead: remove('Mark a plant as dead'),
      undo_care_log: remove('Undo a care log'),
      delete_plant: remove('Delete a plant'),
      identify_plant: add('Identify a plant from a photo'),
      set_plant_photo: change('Set the photo of a plant'),
    })
  })

  it('marks as destructive exactly the tools that need plants:delete', async () => {
    const tools = await listTools()
    const destructive = Array.filter(
      tools,
      (tool) => tool.annotations?.destructiveHint === true
    )

    expect(
      Array.sort(
        Array.map(destructive, (tool) => tool.name),
        Order.String
      )
    ).toEqual(
      Array.sort(
        Record.keys(
          Record.filter(TOOL_SCOPES, (scope) => scope === 'plants:delete')
        ),
        Order.String
      )
    )
    expect(Array.length(destructive)).toBe(3)
  })

  it('tells the model to confirm delete_plant and to offer mark_plant_dead', async () => {
    const tools = await listTools()
    const description = Option.flatMap(
      Array.findFirst(tools, (tool) => tool.name === 'delete_plant'),
      (tool) => Option.fromUndefinedOr(tool.description)
    )

    expect(Option.getOrUndefined(description)).toContain(
      'ask the user to confirm, and offer mark_plant_dead instead'
    )
  })

  it('repeats the title at the top level of each tool', async () => {
    const tools = await listTools()

    for (const tool of tools) {
      expect(tool.title, tool.name).toBeTypeOf('string')
      expect(tool.title, tool.name).toBe(tool.annotations?.title)
    }
  })
})
