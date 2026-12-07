import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import { callTool, connectionWith } from '@lily/mcp/__tests__/mocks/call-tool'
import { ToolsLayer } from '@lily/mcp/tools/handlers'
import {
  API_PREFIX,
  type CatalogPlant,
  ExternalServiceError,
  Rating,
} from '@lily/shared'
import { Array, Effect, Layer, Option } from 'effect'
import { McpServer } from 'effect/ai'
import { describe, expect, it } from 'vitest'

const species = (overrides: Partial<CatalogPlant> = {}): CatalogPlant => ({
  id: 'catalog-1',
  name: 'Monstera',
  scientificName: 'Monstera deliciosa',
  family: 'Araceae',
  description: null,
  category: 'Tropical',
  imageUrl: null,
  wateringFrequencyDays: 7,
  fertilizationFrequencyDays: 30,
  mistingFrequencyDays: null,
  repottingFrequencyDays: null,
  humidityRating: Rating.make(60),
  lightingRating: Rating.make(50),
  petToxicityRating: Rating.make(70),
  wateringRating: Rating.make(40),
  luxNeeded: null,
  ...overrides,
})

/** Calls search_plant_catalog and records the queries it sent the API. */
const search = async (
  args: Record<string, unknown>,
  matches: ReadonlyArray<CatalogPlant> = []
) => {
  const queries: Array<string | undefined> = []
  const result = await callTool(
    'search_plant_catalog',
    args,
    connectionWith(['plants:read']),
    {
      searchPlantCatalog: (query) => {
        queries.push(query)
        return Effect.succeed(matches)
      },
    }
  )
  return { result, queries }
}

const listedTool = (name: string) =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer
    return yield* Option.match(
      Array.findFirst(server.tools, ({ tool }) => tool.name === name),
      {
        onNone: () => Effect.die(new Error(`${name} is not listed`)),
        onSome: ({ tool }) => Effect.succeed(tool),
      }
    )
  }).pipe(
    Effect.provide(
      ToolsLayer.pipe(
        Layer.provideMerge(McpServer.McpServer.layer),
        Layer.provide(createMockApiClient())
      )
    ),
    Effect.runPromise
  )

describe('search_plant_catalog', () => {
  it('lists each matching species with its care needs', async () => {
    const { result, queries } = await search({ query: 'monstera' }, [
      species(),
      species({
        id: 'catalog-2',
        name: 'Swiss cheese vine',
        scientificName: null,
        category: null,
        wateringFrequencyDays: 5,
        fertilizationFrequencyDays: null,
        mistingFrequencyDays: 3,
      }),
    ])

    expect(queries).toEqual(['monstera'])
    expect(result).toEqual({
      isError: false,
      text: [
        '## Plant Catalog (2 found)',
        '',
        '- **Monstera** (_Monstera deliciosa_): Tropical · water every 7 days · fertilize every 30 days · light needs 50/100 · humidity needs 60/100 · pet toxicity 70/100',
        '- **Swiss cheese vine**: water every 5 days · mist every 3 days · light needs 50/100 · humidity needs 60/100 · pet toxicity 70/100',
      ].join('\n'),
    })
  })

  it('sends the query trimmed', async () => {
    const { queries } = await search({ query: '  pothos ' })

    expect(queries).toEqual(['pothos'])
  })

  it.each([
    ['an empty query', ''],
    ['a blank query', '   '],
    ['a query over 100 characters', 'a'.repeat(101)],
  ])('refuses %s before it calls the API', async (_, query) => {
    const { result, queries } = await search({ query })

    expect(result.isError).toBe(true)
    expect(queries).toEqual([])
  })

  it('shows the first ten matches and counts the rest', async () => {
    const { result } = await search(
      { query: 'a' },
      Array.makeBy(12, (i) =>
        species({ id: `catalog-${i}`, name: `Plant ${i}` })
      )
    )

    const lines = result.text.split('\n')
    expect(lines[0]).toBe('## Plant Catalog (12 found)')
    expect(lines.filter((line) => line.startsWith('- **'))).toHaveLength(10)
    expect(lines).toContain(
      '- **Plant 9** (_Monstera deliciosa_): Tropical · water every 7 days · fertilize every 30 days · light needs 50/100 · humidity needs 60/100 · pet toxicity 70/100'
    )
    expect(result.text).not.toContain('Plant 10')
    expect(lines.at(-1)).toBe(
      '2 more matched. Search with a more precise name to narrow it.'
    )
  })

  it('counts the one match it does not show', async () => {
    const { result } = await search(
      { query: 'a' },
      Array.makeBy(11, (i) =>
        species({ id: `catalog-${i}`, name: `Plant ${i}` })
      )
    )

    expect(result.text.split('\n').at(-1)).toBe(
      '1 more matched. Search with a more precise name to narrow it.'
    )
  })

  it('adds no count when it shows every match', async () => {
    const { result } = await search(
      { query: 'a' },
      Array.makeBy(10, (i) =>
        species({ id: `catalog-${i}`, name: `Plant ${i}` })
      )
    )

    expect(result.text).not.toContain('more matched')
  })

  it('advertises the length bounds of the query in tools/list', async () => {
    const tool = await listedTool('search_plant_catalog')

    expect(tool.inputSchema.properties).toMatchObject({
      query: { type: 'string', minLength: 1, maxLength: 100 },
    })
  })

  it('escapes catalog strings and the echoed query', async () => {
    const found = await search({ query: 'x' }, [
      species({
        name: '**bold** <b>x</b>',
        scientificName: '_a_',
        category: '**Cat** <i>',
      }),
    ])
    const missing = await search({ query: '**nothing** <i>' })

    expect(found.result.text).toContain(
      '- **\\*\\*bold\\*\\* \\<b\\>x\\</b\\>** (_\\_a\\__): \\*\\*Cat\\*\\* \\<i\\> · '
    )
    expect(missing.result).toEqual({
      isError: false,
      text: 'No species in the Lily catalog matches "\\*\\*nothing\\*\\* \\<i\\>".',
    })
  })

  it('reports an API failure without the internal URL', async () => {
    const url = `http://api-withlily.railway.internal:3000${API_PREFIX}/plant-catalog?q=monstera`
    const result = await callTool(
      'search_plant_catalog',
      { query: 'monstera' },
      connectionWith(['plants:read']),
      {
        searchPlantCatalog: () =>
          Effect.fail(
            new ExternalServiceError({
              service: 'lily-api',
              method: 'GET',
              url,
              statusCode: 500,
              message: `StatusCode: non 2xx status code (500 GET ${url})`,
            })
          ),
      }
    )

    expect(result).toEqual({
      isError: true,
      text: 'The Lily service could not complete this request. Try again later.',
    })
  })
})
