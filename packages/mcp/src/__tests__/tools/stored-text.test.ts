import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import { callTool, connectionWith } from '@lily/mcp/__tests__/mocks/call-tool'
import type { IApiClient } from '@lily/mcp/api-client'
import { ToolsLayer } from '@lily/mcp/tools/handlers'
import { TOOL_ACCESS } from '@lily/shared/auth/tool-access'
import { Array, Effect, Layer, Order, pipe, Record } from 'effect'
import { McpServer } from 'effect/ai'
import { describe, expect, it } from 'vitest'

const PLANT_ID = '3f2b8c1e-5d4a-4b7e-9c0d-1a2b3c4d5e6f'

const NUL = 'Ki\u0000tchen'

const CASES: ReadonlyArray<
  readonly [
    tool: keyof typeof TOOL_ACCESS,
    field: string,
    methods: ReadonlyArray<keyof IApiClient>,
    args: Record<string, unknown>,
  ]
> = [
  ['create_room', 'name', ['createRoom'], { name: NUL }],
  [
    'create_plant',
    'name',
    ['createPlant'],
    { name: NUL, wateringFrequencyDays: 7 },
  ],
  [
    'create_plant',
    'species',
    ['createPlant', 'searchPlantCatalog'],
    { name: 'Fern', wateringFrequencyDays: 7, species: NUL },
  ],
  ['update_plant', 'name', ['updatePlant'], { plantId: PLANT_ID, name: NUL }],
  [
    'care_plant',
    'notes',
    ['carePlant'],
    { plantId: PLANT_ID, type: 'watering', notes: NUL },
  ],
  [
    'mark_plant_dead',
    'note',
    ['markPlantDead'],
    { plantId: PLANT_ID, note: NUL },
  ],
  ['search_plant_catalog', 'query', ['searchPlantCatalog'], { query: NUL }],
]

const NEITHER_STORED_NOR_SEARCHED = [
  'ask_plant_question.question',
  'ask_plant_question.plantName',
  'set_vacation.startDate',
  'set_vacation.endDate',
  'update_reminders.reminderTime',
  'update_reminders.doNotDisturbStart',
  'update_reminders.doNotDisturbEnd',
]

const listedTools = Effect.gen(function* () {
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

const isFreeText = (schema: unknown): boolean =>
  typeof schema === 'object' &&
  schema !== null &&
  'type' in schema &&
  schema.type === 'string' &&
  !('enum' in schema) &&
  !('pattern' in schema)

describe('free text a tool sends to the API', () => {
  it.each(CASES)(
    '%s refuses U+0000 in its %s before any API call',
    async (tool, field, methods, args) => {
      const sent: unknown[] = []
      const record = (...request: unknown[]) => {
        sent.push(request)
        return Effect.die(new Error('the API was called'))
      }
      const result = await callTool(
        tool,
        args,
        connectionWith([TOOL_ACCESS[tool].scope]),
        Record.fromIterableWith(methods, (method) => [method, record])
      )

      expect(sent).toEqual([])
      expect(result).toEqual({
        isError: true,
        text: `Text cannot contain the NUL character (U+0000)\n  at ["${field}"]`,
      })
    }
  )

  it('covers every plain string input of every listed tool', async () => {
    const tools = await Effect.runPromise(listedTools)
    const freeText = Array.flatMap(tools, ({ name, inputSchema }) =>
      pipe(
        Record.toEntries(inputSchema.properties ?? {}),
        Array.filter(([, schema]) => isFreeText(schema)),
        Array.map(([field]) => `${name}.${field}`)
      )
    )

    expect(Array.sort(freeText, Order.String)).toEqual(
      Array.sort(
        [
          ...Array.map(CASES, ([tool, field]) => `${tool}.${field}`),
          ...NEITHER_STORED_NOR_SEARCHED,
        ],
        Order.String
      )
    )
  })
})
