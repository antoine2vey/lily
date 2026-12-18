import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import { callTool, connectionWith } from '@lily/mcp/__tests__/mocks/call-tool'
import type { IApiClient } from '@lily/mcp/api-client'
import { PlantId } from '@lily/mcp/tools/definitions'
import { ToolsLayer } from '@lily/mcp/tools/handlers'
import { TOOL_ACCESS } from '@lily/shared/auth/tool-access'
import {
  Array,
  Effect,
  Layer,
  Order,
  Predicate,
  Record,
  Schema,
  String,
} from 'effect'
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
  ['ask_plant_question', 'question', ['queryKnowledge'], { question: NUL }],
  [
    'ask_plant_question',
    'plantName',
    ['queryKnowledge'],
    { question: 'Why are the leaves yellow?', plantName: NUL },
  ],
  [
    'identify_plant',
    'image.download_url',
    ['identifyPlant'],
    { image: { download_url: NUL, file_id: 'file-1' } },
  ],
  [
    'identify_plant',
    'image.file_id',
    ['identifyPlant'],
    { image: { download_url: 'https://files.example/a.jpg', file_id: NUL } },
  ],
  [
    'identify_plant',
    'image.mime_type',
    ['identifyPlant'],
    {
      image: {
        download_url: 'https://files.example/a.jpg',
        file_id: 'file-1',
        mime_type: NUL,
      },
    },
  ],
  [
    'identify_plant',
    'image.file_name',
    ['identifyPlant'],
    {
      image: {
        download_url: 'https://files.example/a.jpg',
        file_id: 'file-1',
        file_name: NUL,
      },
    },
  ],
  ...Array.map(
    ['download_url', 'file_id', 'mime_type', 'file_name'],
    (field): (typeof CASES)[number] => [
      'set_plant_photo',
      `image.${field}`,
      ['setPlantImage'],
      {
        plantId: PLANT_ID,
        image: {
          download_url: 'https://files.example/a.jpg',
          file_id: 'file-1',
          [field]: NUL,
        },
      },
    ]
  ),
]

/** Inputs whose own format (a day, a time of day) already refuses U+0000. */
const FORMATTED: typeof CASES = [
  [
    'set_vacation',
    'startDate',
    ['setVacation'],
    { startDate: '2027-01-0\u00001', endDate: '2027-01-05' },
  ],
  [
    'set_vacation',
    'endDate',
    ['setVacation'],
    { startDate: '2027-01-01', endDate: '2027-01-0\u00005' },
  ],
  [
    'update_reminders',
    'reminderTime',
    ['updateReminders'],
    { reminderTime: '08:3\u00000' },
  ],
  [
    'update_reminders',
    'doNotDisturbStart',
    ['updateReminders'],
    { doNotDisturbStart: '22:0\u00000' },
  ],
  [
    'update_reminders',
    'doNotDisturbEnd',
    ['updateReminders'],
    { doNotDisturbEnd: '07:0\u00000' },
  ],
]

/** `image.file_id` as a schema issue writes it: `["image"]["file_id"]`. */
const issuePath = (field: string) =>
  Array.join(
    Array.map(String.split('.')(field), (key) => `["${key}"]`),
    ''
  )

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

type JsonSchema = { readonly [key: string]: unknown }

const isSchema = (value: unknown): value is JsonSchema =>
  Predicate.isObject(value) && !Array.isArray(value)

const schemasIn = (value: unknown): ReadonlyArray<JsonSchema> =>
  Array.isArray(value) ? Array.filter(value, isSchema) : []

const GUID_PATTERN = Schema.toJsonSchemaDocument(PlantId).schema.pattern

const isGuid = (pattern: unknown) =>
  Predicate.isString(pattern) && pattern === GUID_PATTERN

/**
 * The path of every string an input schema takes as free text (no `enum`, not
 * a GUID), through nullable unions, arrays, nested objects, record keys and
 * values, and `$defs`. Any other pattern counts as free text, since a pattern
 * can refuse one sample with U+0000 and take another, so `FORMATTED` proves the
 * refusal by calling the tool.
 */
const freeTextPaths = (
  root: JsonSchema,
  name: string
): ReadonlyArray<string> => {
  const defs = isSchema(root.$defs) ? root.$defs : {}
  const walk = (schema: JsonSchema, path: string): ReadonlyArray<string> => {
    const ref = schema.$ref
    if (Predicate.isString(ref)) {
      const target = defs[String.replace('#/$defs/', '')(ref)]
      return isSchema(target) ? walk(target, path) : []
    }
    if (
      schema.type === 'string' &&
      !('enum' in schema) &&
      !isGuid(schema.pattern)
    ) {
      return [path]
    }
    const properties = isSchema(schema.properties) ? schema.properties : {}
    const patternKeyed = isSchema(schema.patternProperties)
      ? schema.patternProperties
      : {}
    return [
      ...Array.flatMap(Record.toEntries(properties), ([field, value]) =>
        isSchema(value) ? walk(value, `${path}.${field}`) : []
      ),
      ...(isSchema(schema.items) ? walk(schema.items, `${path}[]`) : []),
      ...Array.flatMap(
        [
          ...schemasIn(schema.prefixItems),
          ...schemasIn(schema.anyOf),
          ...schemasIn(schema.oneOf),
          ...schemasIn(schema.allOf),
        ],
        (member) => walk(member, path)
      ),
      ...(isSchema(schema.additionalProperties)
        ? [...walk(schema.additionalProperties, `${path}.*`), `${path}.{key}`]
        : []),
      ...Array.flatMap(Record.toEntries(patternKeyed), ([pattern, value]) => [
        ...(isSchema(value) ? walk(value, `${path}.*`) : []),
        ...walk({ type: 'string', pattern }, `${path}.{key}`),
      ]),
    ]
  }
  return Array.dedupe(walk(root, name))
}

const callRecording = async (
  tool: keyof typeof TOOL_ACCESS,
  args: Record<string, unknown>,
  methods: ReadonlyArray<keyof IApiClient>
) => {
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
  return { sent, result }
}

describe('free text a tool sends to the API', () => {
  it.each(CASES)(
    '%s refuses U+0000 in its %s before any API call',
    async (tool, field, methods, args) => {
      const { sent, result } = await callRecording(tool, args, methods)

      expect(sent).toEqual([])
      expect(result).toEqual({
        isError: true,
        text: `Text cannot contain the NUL character (U+0000)\n  at ${issuePath(field)}`,
      })
    }
  )

  it.each(FORMATTED)(
    '%s refuses U+0000 in the format of its %s before any API call',
    async (tool, field, methods, args) => {
      const { sent, result } = await callRecording(tool, args, methods)

      expect(sent).toEqual([])
      expect(result.isError).toBe(true)
      expect(result.text).toContain(`at ${issuePath(field)}`)
    }
  )

  it('covers every free text input of every listed tool', async () => {
    const tools = await Effect.runPromise(listedTools)
    const freeText = Array.flatMap(tools, ({ name, inputSchema }) =>
      freeTextPaths(inputSchema, name)
    )

    expect(Array.sort(freeText, Order.String)).toEqual(
      Array.sort(
        Array.map(
          [...CASES, ...FORMATTED],
          ([tool, field]) => `${tool}.${field}`
        ),
        Order.String
      )
    )
  })

  it('finds free text inside a nullable, an array, a tuple, a record, its keys, a nested object, a definition and a pattern that takes U+0000', () => {
    const Shop = Schema.Struct({ shop: Schema.String }).annotate({
      identifier: 'Shop',
    })
    const document = Schema.toJsonSchemaDocument(
      Schema.Struct({
        plain: Schema.String,
        nullable: Schema.optionalKey(Schema.NullOr(Schema.String)),
        list: Schema.optionalKey(Schema.Array(Schema.String)),
        nested: Schema.optionalKey(Schema.Struct({ shop: Schema.String })),
        defined: Schema.optionalKey(Shop),
        either: Schema.Union([Schema.String, Schema.Finite]),
        pair: Schema.optionalKey(Schema.Tuple([Schema.String, Schema.Finite])),
        labels: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
        scores: Schema.optionalKey(Schema.Record(Schema.String, Schema.Finite)),
        tags: Schema.optionalKey(Schema.Record(Schema.Trimmed, Schema.String)),
        byPlant: Schema.optionalKey(Schema.Record(PlantId, Schema.Finite)),
        trimmed: Schema.Trimmed,
        prefixed: Schema.TemplateLiteral(['a', Schema.String]),
        tagged: Schema.TemplateLiteral(['id-', Schema.String]),
        kind: Schema.Literals(['a', 'b']),
        count: Schema.Finite,
        flag: Schema.Boolean,
      }),
      { onExcessProperty: 'error' }
    )

    expect(
      Array.sort(
        freeTextPaths(
          { ...document.schema, $defs: document.definitions },
          'probe'
        ),
        Order.String
      )
    ).toEqual([
      'probe.defined.shop',
      'probe.either',
      'probe.labels.*',
      'probe.labels.{key}',
      'probe.list[]',
      'probe.nested.shop',
      'probe.nullable',
      'probe.pair',
      'probe.plain',
      'probe.prefixed',
      'probe.scores.{key}',
      'probe.tagged',
      'probe.tags.*',
      'probe.tags.{key}',
      'probe.trimmed',
    ])
  })
})
