import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import { canopyPlant, makePlant } from '@lily/mcp/__tests__/mocks/plant'
import type { IApiClient } from '@lily/mcp/api-client'
import { Connection } from '@lily/mcp/auth/resolve-user'
import { ToolsLayer } from '@lily/mcp/tools/handlers'
import {
  API_PREFIX,
  type CatalogPlant,
  ExternalServiceError,
  Rating,
} from '@lily/shared'
import type { EnhancedPlantCreateRequest } from '@lily/shared/plant'
import { Array, Effect, Layer, Option, Result } from 'effect'
import { McpSchema, McpServer } from 'effect/ai'
import { describe, expect, it } from 'vitest'

const clientInfo = { name: 'create-plant-test', version: '1.0.0' }

const apiRefusal = (statusCode: number) =>
  new ExternalServiceError({
    service: 'lily-api',
    method: 'POST',
    url: `http://api-withlily.railway.internal:3000${API_PREFIX}/plants`,
    statusCode,
    message: `StatusCode: non 2xx status code (${statusCode} POST)`,
  })

const withServer = <A, E>(
  client: Partial<IApiClient>,
  body: Effect.Effect<A, E, McpServer.McpServer | McpSchema.McpServerClient>
) =>
  body.pipe(
    Effect.provideService(Connection, {
      userId: 'user-1',
      scopes: ['plants:write'],
      usable: ['plants:write'],
      clientKind: 'standard',
      apiJwt: Option.some(Result.succeed('api-jwt')),
    }),
    Effect.provide(
      ToolsLayer.pipe(
        Layer.merge(
          Layer.mock(McpSchema.McpServerClient)({
            clientId: 1,
            protocolVersion: '2025-06-18',
            clientCapabilities: {},
            clientInfo,
            initializePayload: {
              protocolVersion: '2025-06-18',
              capabilities: {},
              clientInfo,
            },
          })
        ),
        Layer.provideMerge(McpServer.McpServer.layer),
        Layer.provide(createMockApiClient(client))
      )
    ),
    Effect.runPromise
  )

const callCreatePlant = (
  args: Record<string, unknown>,
  createPlant: IApiClient['createPlant'],
  client: Partial<IApiClient> = {}
) =>
  withServer(
    { ...client, createPlant },
    Effect.gen(function* () {
      const server = yield* McpServer.McpServer
      const result = yield* server.callTool({
        name: 'create_plant',
        arguments: args,
      })
      return {
        isError: result.isError === true,
        text: result.content
          .map((part) => (part.type === 'text' ? part.text : ''))
          .join(''),
      }
    })
  )

describe('create_plant tool', () => {
  it('creates a Canopy plant when canopy is true and names the Canopy', async () => {
    const sent: EnhancedPlantCreateRequest[] = []

    const result = await callCreatePlant(
      { name: 'Shared Fern', wateringFrequencyDays: 5, canopy: true },
      (body) => {
        sent.push(body)
        return Effect.succeed(canopyPlant)
      }
    )

    expect(sent).toEqual([
      {
        name: 'Shared Fern',
        wateringFrequencyDays: 5,
        luxNeeded: 2000,
        petToxicityRating: 100,
        owner: 'canopy',
      },
    ])
    expect(result.isError).toBe(false)
    expect(result.text).toContain('Canopy: Maple House')
  })

  it('creates a personal plant when canopy is left out', async () => {
    const sent: EnhancedPlantCreateRequest[] = []

    const result = await callCreatePlant(
      { name: 'Monstera', wateringFrequencyDays: 7, petSafe: true },
      (body) => {
        sent.push(body)
        return Effect.succeed(makePlant())
      }
    )

    expect(
      Array.map(sent, (body) => [body.owner, body.petToxicityRating])
    ).toEqual([['me', 0]])
    expect(result.text).not.toContain('Canopy')
  })

  it('tells a user without a Canopy that they have none', async () => {
    const result = await callCreatePlant(
      { name: 'Shared Fern', wateringFrequencyDays: 5, canopy: true },
      () => Effect.fail(apiRefusal(404))
    )

    expect(result).toEqual({
      isError: true,
      text: expect.stringContaining('You are not in a Canopy'),
    })
  })

  it.each([
    ['your own plants', { canopy: false }, 'You have reached your plant limit'],
    ['a Canopy', { canopy: true }, 'Your Canopy has reached its plant limit'],
  ])(
    'names the plant limit of %s without promoting an upgrade',
    async (_, options, limit) => {
      const result = await callCreatePlant(
        { name: 'Monstera', wateringFrequencyDays: 7, ...options },
        () => Effect.fail(apiRefusal(403))
      )

      expect(result.isError).toBe(true)
      expect(result.text).toContain(limit)
      expect(result.text).not.toMatch(/premium|upgrade|not found/i)
    }
  )

  it('documents the canopy option in tools/list', async () => {
    const tool = await withServer(
      {},
      Effect.gen(function* () {
        const server = yield* McpServer.McpServer
        return Array.findFirst(
          server.tools,
          ({ tool }) => tool.name === 'create_plant'
        )
      })
    )

    expect(Option.map(tool, ({ tool }) => tool.inputSchema)).toEqual(
      Option.some(
        expect.objectContaining({
          required: ['name', 'wateringFrequencyDays'],
          properties: expect.objectContaining({
            canopy: expect.objectContaining({
              type: 'boolean',
              description: expect.stringContaining('Canopy'),
            }),
          }),
        })
      )
    )
  })

  it('trims the name it sends', async () => {
    const sent: EnhancedPlantCreateRequest[] = []

    await callCreatePlant(
      { name: '  Fern  ', wateringFrequencyDays: 7 },
      (body) => {
        sent.push(body)
        return Effect.succeed(makePlant())
      }
    )

    expect(Array.map(sent, (body) => body.name)).toEqual(['Fern'])
  })

  it('accepts a name that trims to 100 characters', async () => {
    const sent: EnhancedPlantCreateRequest[] = []

    const result = await callCreatePlant(
      { name: ` ${'x'.repeat(100)} `, wateringFrequencyDays: 7 },
      (body) => {
        sent.push(body)
        return Effect.succeed(makePlant())
      }
    )

    expect(result.isError).toBe(false)
    expect(Array.map(sent, (body) => body.name)).toEqual(['x'.repeat(100)])
  })

  it.each([
    ['blank', '   '],
    ['longer than 100 characters', 'x'.repeat(101)],
  ])('refuses a %s name without calling the API', async (_, name) => {
    const sent: EnhancedPlantCreateRequest[] = []

    const result = await callCreatePlant(
      { name, wateringFrequencyDays: 7 },
      (body) => {
        sent.push(body)
        return Effect.succeed(makePlant())
      }
    )

    expect(result.isError).toBe(true)
    expect(sent).toEqual([])
  })

  it('tells clients that it adds without destroying', async () => {
    const tool = await withServer(
      {},
      Effect.gen(function* () {
        const server = yield* McpServer.McpServer
        return Array.findFirst(
          server.tools,
          ({ tool }) => tool.name === 'create_plant'
        )
      })
    )

    expect(
      Option.map(tool, ({ tool }) => [
        tool.annotations?.destructiveHint,
        tool.inputSchema.properties?.name,
      ])
    ).toEqual(
      Option.some([
        false,
        expect.objectContaining({
          type: 'string',
          description: expect.stringContaining('up to 100 characters'),
        }),
      ])
    )
  })
})

const catalogEntry = (
  entry: Partial<CatalogPlant> & Pick<CatalogPlant, 'name'>
): CatalogPlant => ({
  id: `catalog-${entry.name}`,
  scientificName: null,
  family: null,
  description: null,
  category: null,
  imageUrl: null,
  wateringFrequencyDays: 7,
  fertilizationFrequencyDays: null,
  mistingFrequencyDays: null,
  repottingFrequencyDays: null,
  humidityRating: Rating.make(50),
  lightingRating: Rating.make(50),
  petToxicityRating: Rating.make(50),
  wateringRating: Rating.make(50),
  luxNeeded: null,
  ...entry,
})

const adansonii = catalogEntry({
  name: 'Swiss cheese vine',
  scientificName: 'Monstera adansonii',
  fertilizationFrequencyDays: 30,
})

const deliciosa = catalogEntry({
  name: 'Monstera',
  scientificName: 'Monstera deliciosa',
  description: 'Tropical plant with iconic split leaves',
  category: 'Tropical',
  wateringFrequencyDays: 7,
  fertilizationFrequencyDays: 21,
  mistingFrequencyDays: 3,
  repottingFrequencyDays: 365,
  humidityRating: Rating.make(60),
  lightingRating: Rating.make(3),
  petToxicityRating: Rating.make(60),
  wateringRating: Rating.make(60),
  luxNeeded: 2500,
})

const goldenPothos = catalogEntry({
  name: 'Golden pothos',
  scientificName: 'Epipremnum aureum Golden',
  mistingFrequencyDays: 4,
})

const pothos = catalogEntry({
  name: 'Pothos',
  scientificName: 'Epipremnum aureum',
  mistingFrequencyDays: 5,
})

const catalogAnswering = (
  entries: ReadonlyArray<CatalogPlant>,
  queries: string[] = []
): Partial<IApiClient> => ({
  searchPlantCatalog: (query) => {
    queries.push(query)
    return Effect.succeed(entries)
  },
})

const recording =
  (sent: EnhancedPlantCreateRequest[]) =>
  (body: EnhancedPlantCreateRequest) => {
    sent.push(body)
    return Effect.succeed(makePlant({ name: body.name }))
  }

describe('create_plant with a species', () => {
  it('takes the care of the entry whose scientific name matches, before the first result', async () => {
    const sent: EnhancedPlantCreateRequest[] = []
    const queries: string[] = []

    const result = await callCreatePlant(
      {
        name: 'Kitchen monstera',
        wateringFrequencyDays: 7,
        species: 'monstera DELICIOSA',
      },
      recording(sent),
      catalogAnswering([adansonii, deliciosa], queries)
    )

    expect(queries).toEqual(['monstera DELICIOSA'])
    expect(sent).toEqual([
      {
        name: 'Kitchen monstera',
        wateringFrequencyDays: 7,
        description: 'Tropical plant with iconic split leaves',
        category: 'Tropical',
        fertilizationFrequencyDays: 21,
        mistingFrequencyDays: 3,
        repottingFrequencyDays: 365,
        luxNeeded: 2500,
        lightingRating: 3,
        humidityRating: 60,
        wateringRating: 60,
        petToxicityRating: 60,
        owner: 'me',
      },
    ])
    expect(result.isError).toBe(false)
    expect(result.text).toContain(
      'Matched **Monstera** (_Monstera deliciosa_) in the Lily catalog by its scientific name.'
    )
    expect(result.text).toContain(
      'fertilizing every 21 days, misting every 3 days, repotting every 365 days'
    )
  })

  it('matches a common name when no scientific name does', async () => {
    const sent: EnhancedPlantCreateRequest[] = []

    const result = await callCreatePlant(
      { name: 'Desk pothos', wateringFrequencyDays: 7, species: 'pothos' },
      recording(sent),
      catalogAnswering([goldenPothos, pothos])
    )

    expect(Array.map(sent, (body) => body.mistingFrequencyDays)).toEqual([5])
    expect(result.text).toContain(
      'Matched **Pothos** (_Epipremnum aureum_) in the Lily catalog by its common name.'
    )
  })

  it('uses the first catalog result when no name is exact, and says so', async () => {
    const sent: EnhancedPlantCreateRequest[] = []

    const result = await callCreatePlant(
      { name: 'Vine', wateringFrequencyDays: 7, species: 'epipremnum' },
      recording(sent),
      catalogAnswering([goldenPothos, pothos])
    )

    expect(Array.map(sent, (body) => body.mistingFrequencyDays)).toEqual([4])
    expect(result.text).toContain(
      'No catalog name is exactly "epipremnum", so Lily used the closest entry, **Golden pothos** (_Epipremnum aureum Golden_).'
    )
  })

  it('adds the plant by its name when the catalog has no match, and says so', async () => {
    const sent: EnhancedPlantCreateRequest[] = []

    const result = await callCreatePlant(
      {
        name: 'Mystery',
        wateringFrequencyDays: 9,
        species: 'Unknownus plantus',
      },
      recording(sent),
      catalogAnswering([])
    )

    expect(sent).toEqual([
      {
        name: 'Mystery',
        wateringFrequencyDays: 9,
        luxNeeded: 2000,
        petToxicityRating: 100,
        owner: 'me',
      },
    ])
    expect(result.isError).toBe(false)
    expect(result.text).toContain(
      'No species in the Lily catalog matches "Unknownus plantus", so Lily added the plant by its name, without catalog care.'
    )
  })

  it('adds the plant by its name when the catalog fails, and says it was not checked', async () => {
    const sent: EnhancedPlantCreateRequest[] = []

    const result = await callCreatePlant(
      { name: 'Fern', wateringFrequencyDays: 5, species: 'Nephrolepis' },
      recording(sent),
      {
        searchPlantCatalog: () =>
          Effect.fail(
            new ExternalServiceError({
              service: 'lily-api',
              method: 'GET',
              url: `http://api-withlily.railway.internal:3000${API_PREFIX}/plant-catalog?q=Nephrolepis`,
              statusCode: 500,
              message: 'StatusCode: non 2xx status code (500 GET)',
            })
          ),
      }
    )

    expect(Array.map(sent, (body) => [body.name, body.category])).toEqual([
      ['Fern', undefined],
    ])
    expect(result.isError).toBe(false)
    expect(result.text).toContain(
      'Lily could not reach its plant catalog, so it did not check "Nephrolepis"'
    )
    expect(result.text).not.toContain('railway.internal')
  })

  it('does not read the catalog without a species', async () => {
    const queries: string[] = []

    const result = await callCreatePlant(
      { name: 'Fern', wateringFrequencyDays: 5 },
      () => Effect.succeed(makePlant()),
      catalogAnswering([deliciosa], queries)
    )

    expect(queries).toEqual([])
    expect(result.text).not.toContain('catalog')
  })

  it('leaves out a catalog interval past what a connection can set, and says so', async () => {
    const sent: EnhancedPlantCreateRequest[] = []
    const cactus = catalogEntry({
      name: 'Cactus',
      scientificName: 'Cactaceae',
      wateringFrequencyDays: 21,
      fertilizationFrequencyDays: 90,
      repottingFrequencyDays: 730,
    })

    const result = await callCreatePlant(
      { name: 'Spike', wateringFrequencyDays: 14, species: 'Cactaceae' },
      recording(sent),
      catalogAnswering([cactus])
    )

    expect(
      Array.map(sent, (body) => [
        body.fertilizationFrequencyDays,
        body.repottingFrequencyDays,
      ])
    ).toEqual([[90, undefined]])
    expect(result.text).toContain(
      'The catalog has repotting every 730 days, more than the 365 a connection can set, so repotting has no schedule.'
    )
    expect(result.text).toContain(
      'The catalog waters this species every 21 days.'
    )
  })

  it.each([
    [true, 0],
    [false, 100],
  ])('lets petSafe %s win over the catalog', async (petSafe, rating) => {
    const sent: EnhancedPlantCreateRequest[] = []

    await callCreatePlant(
      {
        name: 'Monstera',
        wateringFrequencyDays: 7,
        species: 'Monstera deliciosa',
        petSafe,
      },
      recording(sent),
      catalogAnswering([deliciosa])
    )

    expect(Array.map(sent, (body) => body.petToxicityRating)).toEqual([rating])
  })

  it('escapes the species and the catalog names it prints', async () => {
    const result = await callCreatePlant(
      { name: 'Odd', wateringFrequencyDays: 7, species: '**bold** [x](y)' },
      () => Effect.succeed(makePlant()),
      catalogAnswering([catalogEntry({ name: 'A_b*c', scientificName: 'D`e' })])
    )

    expect(result.text).toContain('"\\*\\*bold\\*\\* \\[x\\]\\(y\\)"')
    expect(result.text).toContain('**A\\_b\\*c** (_D\\`e_)')
  })

  it.each([
    ['blank', '   '],
    ['longer than 100 characters', `**${'x'.repeat(500)}**`],
  ])(
    'refuses a %s species before reading the catalog or adding the plant',
    async (_, species) => {
      const sent: EnhancedPlantCreateRequest[] = []
      const queries: string[] = []

      const result = await callCreatePlant(
        { name: 'Fern', wateringFrequencyDays: 7, species },
        recording(sent),
        catalogAnswering([deliciosa], queries)
      )

      expect(result.isError).toBe(true)
      expect([queries, sent]).toEqual([[], []])
    }
  )

  it('names the plant limit, not the catalog, when the account is full', async () => {
    const result = await callCreatePlant(
      {
        name: 'Monstera',
        wateringFrequencyDays: 7,
        species: 'Monstera deliciosa',
      },
      () => Effect.fail(apiRefusal(403)),
      catalogAnswering([deliciosa])
    )

    expect(result).toEqual({
      isError: true,
      text: expect.stringContaining(
        'You have reached your plant limit, so Lily did not add this plant.'
      ),
    })
    expect(result.text).not.toMatch(/premium|upgrade|catalog/i)
  })

  it('tells the model to identify a shared photo and pass the species', async () => {
    const tool = await withServer(
      {},
      Effect.gen(function* () {
        const server = yield* McpServer.McpServer
        return Array.findFirst(
          server.tools,
          ({ tool }) => tool.name === 'create_plant'
        )
      })
    )

    expect(
      Option.map(tool, ({ tool }) => [
        tool.description,
        tool.inputSchema.required,
        tool.inputSchema.properties?.species,
      ])
    ).toEqual(
      Option.some([
        expect.stringMatching(
          /photo.*identify the species yourself.*tell the user your guess.*pass it as species.*takes no image/
        ),
        ['name', 'wateringFrequencyDays'],
        expect.objectContaining({
          type: 'string',
          description: expect.stringContaining('up to 100 characters'),
        }),
      ])
    )
  })
})
