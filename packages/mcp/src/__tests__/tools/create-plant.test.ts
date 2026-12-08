import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import { catalogEntry, servedCatalog } from '@lily/mcp/__tests__/mocks/catalog'
import { canopyPlant, makePlant } from '@lily/mcp/__tests__/mocks/plant'
import type { IApiClient, PlantCreated } from '@lily/mcp/api-client'
import { Connection } from '@lily/mcp/auth/resolve-user'
import { ToolsLayer } from '@lily/mcp/tools/handlers'
import {
  API_PREFIX,
  type CatalogPlant,
  ExternalServiceError,
} from '@lily/shared'
import {
  CARE_INTERVAL_MAX_DAYS,
  type EnhancedPlantCreateRequest,
  type Plant,
} from '@lily/shared/plant'
import { CATALOG } from '@lily/shared/plant-catalog'
import { Array, Effect, Layer, Option, pipe, Result, String } from 'effect'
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
      features: [],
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

const callTool = (
  client: Partial<IApiClient>,
  name: string,
  args: Record<string, unknown>
) =>
  withServer(
    client,
    Effect.gen(function* () {
      const server = yield* McpServer.McpServer
      const result = yield* server.callTool({ name, arguments: args })
      return {
        isError: result.isError === true,
        text: result.content
          .map((part) => (part.type === 'text' ? part.text : ''))
          .join(''),
      }
    })
  )

const added = (plant: Plant): PlantCreated => ({ plant, replayed: false })

const callCreatePlant = (
  args: Record<string, unknown>,
  createPlant: IApiClient['createPlant'],
  client: Partial<IApiClient> = {}
) => callTool({ ...client, createPlant }, 'create_plant', args)

describe('create_plant tool', () => {
  it('creates a Canopy plant when canopy is true and names the Canopy', async () => {
    const sent: EnhancedPlantCreateRequest[] = []

    const result = await callCreatePlant(
      { name: 'Shared Fern', wateringFrequencyDays: 5, canopy: true },
      (body) => {
        sent.push(body)
        return Effect.succeed(added(canopyPlant))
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
        return Effect.succeed(added(makePlant()))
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
        return Effect.succeed(added(makePlant()))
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
        return Effect.succeed(added(makePlant()))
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
        return Effect.succeed(added(makePlant()))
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

const catalogAnswering = (
  entries: ReadonlyArray<CatalogPlant>,
  queries: Array<string | undefined> = []
): Partial<IApiClient> => ({
  searchPlantCatalog: (query) => {
    queries.push(query)
    return Effect.succeed(entries)
  },
})

const catalogFailure = (statusCode: number | undefined) =>
  new ExternalServiceError({
    service: 'lily-api',
    method: 'GET',
    url: `http://api-withlily.railway.internal:3000${API_PREFIX}/plant-catalog`,
    ...(statusCode === undefined ? {} : { statusCode }),
    message: 'StatusCode: non 2xx status code (GET)',
  })

const catalogFailing = (
  statusCode: number | undefined
): Partial<IApiClient> => ({
  searchPlantCatalog: () => Effect.fail(catalogFailure(statusCode)),
})

const ADDED_ID = '0b6a7c1e-3f4d-4e8a-9c2b-5d6e7f8a9b0c'

const recording =
  (sent: EnhancedPlantCreateRequest[]) =>
  (body: EnhancedPlantCreateRequest) => {
    sent.push(body)
    return Effect.succeed(added(makePlant({ id: ADDED_ID, name: body.name })))
  }

const addWithSpecies = async (
  species: string,
  client: Partial<IApiClient>,
  options: Record<string, unknown> = {}
) => {
  const sent: EnhancedPlantCreateRequest[] = []
  const result = await callCreatePlant(
    { name: 'My plant', wateringFrequencyDays: 7, species, ...options },
    recording(sent),
    client
  )
  return { sent, ...result }
}

const BY_NAME_ONLY = {
  name: 'My plant',
  wateringFrequencyDays: 7,
  luxNeeded: 2000,
  petToxicityRating: 100,
  owner: 'me',
}

describe('create_plant with a species', () => {
  it('reads the whole catalog once and takes the care of the entry whose scientific name matches', async () => {
    const queries: Array<string | undefined> = []

    const result = await addWithSpecies(
      'monstera DELICIOSA',
      catalogAnswering(servedCatalog('en'), queries)
    )

    expect(queries).toEqual([undefined])
    expect(result.sent).toEqual([
      {
        name: 'My plant',
        wateringFrequencyDays: 7,
        description: 'Tropical plant with iconic split leaves',
        category: 'Tropical',
        fertilizationFrequencyDays: 21,
        mistingFrequencyDays: 3,
        repottingFrequencyDays: 365,
        luxNeeded: 2500,
        lightingRating: 50,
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
    expect(result.text).not.toContain('The catalog waters')
  })

  it.each([
    [
      'en',
      'pothos',
      'Matched **Pothos** (_Epipremnum aureum_) in the Lily catalog by its common name.',
    ],
    [
      'en',
      "Epipremnum aureum 'Marble Queen'",
      'Matched **Pothos** (_Epipremnum aureum_) in the Lily catalog by its scientific name.',
    ],
    [
      'en',
      'Monstera deliciosa ‘Thai Constellation’',
      'Matched **Monstera** (_Monstera deliciosa_) in the Lily catalog by its scientific name.',
    ],
    [
      'en',
      '"Monstera deliciosa."',
      'Matched **Monstera** (_Monstera deliciosa_) in the Lily catalog by its scientific name.',
    ],
    [
      'en',
      'CALATHÉA',
      'Matched **Calathea** (_Calathea orbifolia_) in the Lily catalog by its common name.',
    ],
    [
      'en',
      'Langue de belle-mère',
      'by its French name "Langue de belle-mère".',
    ],
    [
      'en',
      'orchidee',
      'Matched **Orchid** (_Phalaenopsis spp._) in the Lily catalog by its French name "Orchidée".',
    ],
    [
      'en',
      'chaine de coeurs',
      'Matched **String of Hearts** (_Ceropegia woodii_) in the Lily catalog by its French name "Chaîne de cœurs".',
    ],
    ['fr', 'Snake Plant', 'Matched **Langue de belle-mère**'],
    ['fr', 'Snake Plant', 'by its English name "Snake Plant".'],
    ['fr', 'Langue de belle-mère', 'by its common name.'],
  ] as const)(
    'on a %s account, matches %s exactly and names the name that matched',
    async (language, species, line) => {
      const result = await addWithSpecies(
        species,
        catalogAnswering(servedCatalog(language))
      )

      expect(result.text).toContain(line)
      expect(Array.map(result.sent, (body) => body.category)).not.toEqual([
        undefined,
      ])
    }
  )

  it.each([
    ['Rose', ['Rosemary']],
    ['Aster', ['String of Pearls']],
    ['Lily', ['Peace Lily']],
    ['Grass', ['Spider Plant']],
    [
      'Tropical',
      [
        'Alocasia',
        'Bird of Paradise',
        'Calathea',
        'Cast Iron Plant',
        'Chinese Evergreen',
      ],
    ],
    [
      'Araceae',
      [
        'Alocasia',
        'Anthurium',
        'Chinese Evergreen',
        'Dieffenbachia',
        'Monstera',
      ],
    ],
    [
      'Succulent',
      ['Aloe Vera', 'Cactus', 'Echeveria', 'Jade Plant', 'Snake Plant'],
    ],
    ['Golden pothos', ['Pothos']],
    ["Pothos N'Joy", ['Pothos']],
  ] as const)(
    'adds no plant for %s, which no catalog name is, and lists %j',
    async (species, candidates) => {
      const result = await addWithSpecies(
        species,
        catalogAnswering(servedCatalog('en'))
      )

      expect(result.sent).toEqual([])
      expect(result.isError).toBe(false)
      expect(result.text).toContain(
        `No exact catalog match was found for "${species}", so Lily did not add the plant.`
      )
      expect(
        Array.map(
          Array.fromIterable(result.text.matchAll(/\*\*([^*]+)\*\* \(_/g)),
          ([, name]) => name
        )
      ).toEqual(candidates)
    }
  )

  it('tells the model to ask the user, then call again with an exact name or without species', async () => {
    const result = await addWithSpecies(
      'Rose',
      catalogAnswering(servedCatalog('en'))
    )

    expect(result.text).toBe(
      [
        'No exact catalog match was found for "Rose", so Lily did not add the plant.',
        'Close catalog entries, each with the species to send for it:',
        '- **Rosemary** (_Salvia rosmarinus_): species `Salvia rosmarinus`',
        'Ask the user which one this plant is. Then call create_plant again with the species shown for that entry to add the plant with its care, or without species to add it by its name with your values.',
      ].join('\n')
    )
  })

  it.each(['a', 'Unknownus plantus'])(
    'adds %s by its name when no entry is close, and says so',
    async (species) => {
      const result = await addWithSpecies(
        species,
        catalogAnswering(servedCatalog('en'))
      )

      expect(result.sent).toEqual([BY_NAME_ONLY])
      expect(result.text).toContain(
        `No exact catalog match was found for "${species}", and no catalog entry is close, so Lily added the plant with your values, without catalog care.\nTo change its care, call update_plant with ID ${ADDED_ID}. Calling create_plant for it again would add a second plant.`
      )
    }
  )

  it('names the common name to send for an entry without a scientific name', async () => {
    const result = await addWithSpecies(
      'ivy',
      catalogAnswering([catalogEntry({ name: 'Aardvark', family: 'Ivyaceae' })])
    )

    expect(result.text).toContain('- **Aardvark**: species `Aardvark`')
  })

  it.each([
    [
      429,
      'The plant catalog is busy, so Lily did not check "Nephrolepis" and added the plant by its name, without catalog care.',
    ],
    [
      401,
      'Lily refused the catalog lookup, so it did not check "Nephrolepis" and added the plant by its name, without catalog care.',
    ],
    [
      403,
      'Lily refused the catalog lookup, so it did not check "Nephrolepis" and added the plant by its name, without catalog care.',
    ],
    [
      500,
      'Lily could not reach its plant catalog, so it did not check "Nephrolepis" and added the plant by its name, without catalog care.',
    ],
    [
      undefined,
      'Lily could not reach its plant catalog, so it did not check "Nephrolepis" and added the plant by its name, without catalog care.',
    ],
  ])(
    'adds the plant by its name when the catalog answers %s, and says why it was not checked',
    async (statusCode, line) => {
      const result = await addWithSpecies(
        'Nephrolepis',
        catalogFailing(statusCode)
      )

      expect(result.sent).toEqual([BY_NAME_ONLY])
      expect(result.isError).toBe(false)
      expect(result.text).toContain(
        `${line}\nTo change its care, call update_plant with ID ${ADDED_ID}. Calling create_plant for it again would add a second plant.`
      )
      expect(result.text).not.toMatch(/retry|railway\.internal/i)
    }
  )

  it('does not read the catalog without a species', async () => {
    const queries: Array<string | undefined> = []

    const result = await callCreatePlant(
      { name: 'Fern', wateringFrequencyDays: 5 },
      () => Effect.succeed(added(makePlant())),
      catalogAnswering(servedCatalog('en'), queries)
    )

    expect(queries).toEqual([])
    expect(result.text).not.toMatch(/catalog care|matched|close/i)
  })

  it('adds the plant by its name when the catalog has no entries, and says so', async () => {
    const result = await addWithSpecies('Nephrolepis', catalogAnswering([]))

    expect(result.sent).toEqual([BY_NAME_ONLY])
    expect(result.text).toContain(
      'Lily\'s plant catalog has no entries, so it did not check "Nephrolepis" and added the plant by its name, without catalog care.'
    )
  })

  it.each([
    [
      'the catalog fails',
      catalogFailing(500),
      'Dieffenbachia seguine',
      true,
      0,
      'marked safe for cats and dogs only because you said it is',
    ],
    [
      'no entry is close',
      catalogAnswering(servedCatalog('en')),
      'Unknownus plantus',
      false,
      100,
      'not marked safe for cats and dogs, because you said it is not',
    ],
    [
      'no species is given',
      catalogAnswering(servedCatalog('en')),
      undefined,
      undefined,
      100,
      'not marked safe for cats and dogs, because you did not say it is',
    ],
  ] as const)(
    'stores the pet safety the model gave when %s, and says Lily did not check it',
    async (_, client, species, petSafe, rating, stored) => {
      const sent: EnhancedPlantCreateRequest[] = []

      const result = await callCreatePlant(
        {
          name: 'My plant',
          wateringFrequencyDays: 7,
          ...(species === undefined ? {} : { species }),
          ...(petSafe === undefined ? {} : { petSafe }),
        },
        recording(sent),
        client
      )

      expect(Array.map(sent, (body) => body.petToxicityRating)).toEqual([
        rating,
      ])
      expect(result.text).toContain(
        `Lily did not check pet safety against its catalog, so the plant is ${stored}.`
      )
    }
  )

  it('says nothing of unchecked pet safety when the catalog matched', async () => {
    const result = await addWithSpecies(
      'Dieffenbachia seguine',
      catalogAnswering(servedCatalog('en')),
      { petSafe: true }
    )

    expect(result.text).not.toContain('did not check pet safety')
  })

  it('takes every interval of every catalog species', async () => {
    const results = await Effect.runPromise(
      Effect.forEach(CATALOG, ({ scientificName }) =>
        Effect.promise(() =>
          addWithSpecies(scientificName, catalogAnswering(servedCatalog('en')))
        )
      )
    )

    expect(
      Array.filter(
        results,
        ({ text }) =>
          !String.includes('by its scientific name.')(text) ||
          String.includes('has no schedule')(text) ||
          String.includes('interval of')(text)
      )
    ).toEqual([])
    expect(
      Array.flatMap(results, ({ sent }) =>
        Array.map(sent, (body) => body.repottingFrequencyDays)
      )
    ).toContain(730)
  })

  it.each([
    [
      CARE_INTERVAL_MAX_DAYS + 170,
      `The catalog has repotting every ${CARE_INTERVAL_MAX_DAYS + 170} days, more than the ${CARE_INTERVAL_MAX_DAYS} a connection can set, so repotting has no schedule.`,
    ],
    [
      0,
      `The catalog's repotting interval of 0 days is not a whole number from 1 to ${CARE_INTERVAL_MAX_DAYS}, so repotting has no schedule.`,
    ],
    [
      2.5,
      `The catalog's repotting interval of 2.5 days is not a whole number from 1 to ${CARE_INTERVAL_MAX_DAYS}, so repotting has no schedule.`,
    ],
  ])(
    'leaves out a catalog interval of %s days, which a connection cannot set, and says why',
    async (days, line) => {
      const cactus = catalogEntry({
        name: 'Cactus',
        scientificName: 'Cactaceae',
        wateringFrequencyDays: 21,
        fertilizationFrequencyDays: 90,
        repottingFrequencyDays: days,
      })

      const result = await addWithSpecies(
        'Cactaceae',
        catalogAnswering([cactus]),
        { wateringFrequencyDays: 14 }
      )

      expect(
        Array.map(result.sent, (body) => [
          body.fertilizationFrequencyDays,
          body.repottingFrequencyDays,
        ])
      ).toEqual([[90, undefined]])
      expect(result.text).toContain(line)
      expect(result.text).toContain(
        'The catalog waters this species every 21 days.'
      )
    }
  )

  it('gives a matched entry without a light need bright indirect light', async () => {
    const result = await addWithSpecies(
      'Shadeus',
      catalogAnswering([catalogEntry({ name: 'Shadeus', luxNeeded: null })])
    )

    expect(Array.map(result.sent, (body) => body.luxNeeded)).toEqual([2000])
  })

  const FROM_CATALOG = 'light and humidity needs and pet safety.'
  const CATALOG_TOXIC =
    'The catalog rates this species toxic to cats and dogs, so Lily kept it marked toxic and did not apply the statement that it is pet safe.'
  const MODEL_CAUTION =
    'The catalog rates this species pet safe, but you said it is not, so Lily stored it as not pet safe.'

  it.each([
    ['Dieffenbachia', true, 80, [FROM_CATALOG, CATALOG_TOXIC]],
    ['Monstera deliciosa', true, 60, [FROM_CATALOG, CATALOG_TOXIC]],
    ['Calathea', true, 10, [FROM_CATALOG]],
    ['Dieffenbachia', false, 80, [FROM_CATALOG]],
    ['Calathea', false, 100, [MODEL_CAUTION]],
    ['Chlorophytum comosum', false, 100, [MODEL_CAUTION]],
    ['Dieffenbachia', undefined, 80, [FROM_CATALOG]],
    ['Calathea', undefined, 10, [FROM_CATALOG]],
  ] as const)(
    '%s with petSafe %s stores pet toxicity %s, the more cautious, and says where it came from',
    async (species, petSafe, rating, lines) => {
      const result = await addWithSpecies(
        species,
        catalogAnswering(servedCatalog('en')),
        petSafe === undefined ? {} : { petSafe }
      )

      expect(Array.map(result.sent, (body) => body.petToxicityRating)).toEqual([
        rating,
      ])
      expect(
        Array.filter([FROM_CATALOG, CATALOG_TOXIC, MODEL_CAUTION], (line) =>
          result.text.includes(line)
        )
      ).toEqual(lines)
    }
  )

  it('escapes the species and the catalog names it prints', async () => {
    const result = await addWithSpecies(
      '**bold** [x](y) abc',
      catalogAnswering([
        catalogEntry({ name: 'abc_d*e', scientificName: 'D`e' }),
      ])
    )

    expect(result.text).toContain('"\\*\\*bold\\*\\* \\[x\\]\\(y\\) abc"')
    expect(result.text).toContain('**abc\\_d\\*e** (_D\\`e_)')
  })

  it.each([
    ['blank', '   '],
    ['longer than 100 characters', `**${'x'.repeat(500)}**`],
  ])(
    'refuses a %s species before reading the catalog or adding the plant',
    async (_, species) => {
      const queries: Array<string | undefined> = []

      const result = await addWithSpecies(
        species,
        catalogAnswering(servedCatalog('en'), queries)
      )

      expect(result.isError).toBe(true)
      expect([queries, result.sent]).toEqual([[], []])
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
      catalogAnswering(servedCatalog('en'))
    )

    expect(result).toEqual({
      isError: true,
      text: expect.stringContaining(
        'You have reached your plant limit, so Lily did not add this plant.'
      ),
    })
    expect(result.text).not.toMatch(/premium|upgrade|catalog/i)
  })

  it('tells the model to identify a shared photo, pass the species, and what an inexact name does', async () => {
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
          /photo.*identify the species yourself.*tell the user your guess.*pass it as species.*takes no image.*three outcomes.*exactly the scientific name.*entry's care.*close catalog entries exist, Lily adds nothing.*up to five.*each with the species to send.*ask the user.*again with that species, or without species.*no entry is close, or Lily cannot read its catalog, Lily adds the plant.*update_plant.*do not call create_plant for it again/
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

describe('create_plant after a near miss', () => {
  const account = (client: Partial<IApiClient>) => {
    const plants: EnhancedPlantCreateRequest[] = []
    return {
      plants,
      add: (args: Record<string, unknown>) =>
        callCreatePlant(
          { name: 'My plant', wateringFrequencyDays: 7, ...args },
          recording(plants),
          client
        ),
    }
  }

  it.each([
    ['Rose', 'Rosemary', 'Herb'],
    ['Tropical', 'Calathea orbifolia', 'Tropical'],
  ])(
    'adds nothing for %s, then exactly one plant with catalog care for the exact name %s',
    async (nearMiss, exact, category) => {
      const { plants, add } = account(catalogAnswering(servedCatalog('en')))

      expect(plants).toHaveLength(0)
      await add({ species: nearMiss })
      expect(plants).toHaveLength(0)
      const retry = await add({ species: exact })

      expect(Array.map(plants, (body) => body.category)).toEqual([category])
      expect(retry.text).toContain('in the Lily catalog by its')
    }
  )

  it.each(['Rose', 'Tropical'])(
    'adds nothing for %s, then exactly one plant by its name without species',
    async (nearMiss) => {
      const queries: Array<string | undefined> = []
      const { plants, add } = account(
        catalogAnswering(servedCatalog('en'), queries)
      )

      expect(plants).toHaveLength(0)
      await add({ species: nearMiss })
      expect(plants).toHaveLength(0)
      const retry = await add({})

      expect(plants).toEqual([BY_NAME_ONLY])
      expect(queries).toEqual([undefined])
      expect(retry.text).not.toMatch(/catalog care|matched|close/i)
    }
  )

  it('adds one plant when the catalog is busy, then answers, and the model does what the first answer says', async () => {
    const plants: EnhancedPlantCreateRequest[] = []
    const updates: Array<readonly [string, unknown]> = []
    let reads = 0
    const client: Partial<IApiClient> = {
      searchPlantCatalog: () => {
        reads += 1
        return reads === 1
          ? Effect.fail(catalogFailure(429))
          : Effect.succeed(servedCatalog('en'))
      },
      createPlant: recording(plants),
      updatePlant: (plantId, body) => {
        updates.push([plantId, body])
        return Effect.succeed(makePlant({ id: plantId }))
      },
    }
    const first = {
      name: 'My rosemary',
      wateringFrequencyDays: 7,
      species: 'Rosemary',
    }

    const answer = await callTool(client, 'create_plant', first)
    expect(plants).toHaveLength(1)
    const next = callTheAnswerAsks(answer.text, first)
    await callTool(client, next.name, next.arguments)

    expect(next.name).toBe('update_plant')
    expect(plants).toHaveLength(1)
    expect(updates).toEqual([[ADDED_ID, { fertilizationFrequencyDays: 30 }]])
  })
})

/**
 * The call a model makes after an answer: a retry when the answer invites
 * one, else the update the answer names.
 */
const callTheAnswerAsks = (
  text: string,
  previous: Record<string, unknown>
): { readonly name: string; readonly arguments: Record<string, unknown> } =>
  pipe(
    String.match(/retry/i)(text),
    Option.map(() => ({ name: 'create_plant', arguments: previous })),
    Option.orElse(() =>
      Option.map(
        String.match(/call update_plant with ID ([0-9a-f-]+)\./)(text),
        ([, plantId]) => ({
          name: 'update_plant',
          arguments: { plantId, fertilizationFrequencyDays: 30 },
        })
      )
    ),
    Option.getOrThrowWith(
      () => new Error(`The answer asks for no call: ${text}`)
    )
  )

const CANDIDATE_LINE = /^- ((\*\*(.+)\*\* \(_(.+)_\)): species `(.+)`)$/m

const unescaped = String.replaceAll(/\\(.)/g, '$1')

describe('create_plant with a candidate it printed', () => {
  it.each(['en', 'fr'] as const)(
    "on a %s account, adds one plant with the entry's care for each way the model can pass back each candidate",
    async (language) => {
      const catalog = servedCatalog(language)

      const passedBack = await Effect.runPromise(
        Effect.forEach(catalog, (entry) =>
          Effect.promise(async () => {
            const nearMiss = await addWithSpecies(
              `${entry.name} Hybrid`,
              catalogAnswering([entry])
            )
            const [
              line = '',
              withoutDash = '',
              markdown = '',
              common = '',
              scientific = '',
              exact = '',
            ] = Option.getOrElse(
              String.match(CANDIDATE_LINE)(nearMiss.text),
              () => []
            )
            const forms = [
              exact,
              `${unescaped(common)} (${unescaped(scientific)})`,
              markdown,
              line,
              withoutDash,
            ]
            const added = await Promise.all(
              Array.map(forms, (species) =>
                addWithSpecies(species, catalogAnswering(catalog))
              )
            )
            return [
              nearMiss.sent.length,
              Array.map(added, ({ sent }) =>
                Array.map(sent, (body) => body.description)
              ),
            ] as const
          })
        )
      )

      expect(passedBack).toEqual(
        Array.map(
          catalog,
          (entry) =>
            [0, Array.replicate([entry.description ?? undefined], 5)] as const
        )
      )
    },
    30_000
  )
})

/**
 * The API's keyed create: a key sent again with the same body answers the
 * plant it first added, and a key sent with another body is refused with 422.
 */
const keyedApi = () => {
  const keys: string[] = []
  const firsts = new Map<string, { body: string; plant: Plant }>()
  const createPlant: IApiClient['createPlant'] = (body, key) => {
    keys.push(key)
    const sent = JSON.stringify(body)
    const first = firsts.get(key)
    if (first === undefined) {
      const plant = makePlant({
        id: `plant-${firsts.size + 1}`,
        name: body.name,
      })
      firsts.set(key, { body: sent, plant })
      return Effect.succeed({ plant, replayed: false })
    }
    return first.body === sent
      ? Effect.succeed({ plant: first.plant, replayed: true })
      : Effect.fail(apiRefusal(422))
  }
  return { keys, firsts, createPlant }
}

describe('create_plant called again', () => {
  it('adds one plant for two identical calls and says the second added nothing', async () => {
    const api = keyedApi()
    const pothos = { name: 'Pothos', wateringFrequencyDays: 7 }

    await callCreatePlant(pothos, api.createPlant)
    const again = await callCreatePlant(pothos, api.createPlant)

    expect(api.keys).toEqual([api.keys[0], api.keys[0]])
    expect(api.firsts.size).toBe(1)
    expect(again).toEqual({
      isError: false,
      text: `**Pothos** (ID: plant-1) was already added by an identical create_plant call, so Lily added nothing. To add another identical plant, call create_plant again with a different name, such as "Pothos 2".`,
    })
  })

  it.each([
    ['name', { name: 'Pothos 2' }],
    ['watering interval', { wateringFrequencyDays: 8 }],
    ['species', { species: 'Epipremnum aureum' }],
    ['pet safety', { petSafe: true }],
    ['owner', { canopy: true }],
  ])('adds a second plant for a call with another %s', async (_, change) => {
    const api = keyedApi()
    const pothos = { name: 'Pothos', wateringFrequencyDays: 7 }

    await callCreatePlant(pothos, api.createPlant)
    const second = await callCreatePlant(
      { ...pothos, ...change },
      api.createPlant
    )

    expect(new Set(api.keys).size).toBe(2)
    expect(api.firsts.size).toBe(2)
    expect(second.text).toContain('Added **')
  })

  it('refuses a call whose key the API saw with another body', async () => {
    const result = await callCreatePlant(
      { name: 'Pothos', wateringFrequencyDays: 7 },
      () => Effect.fail(apiRefusal(422))
    )

    expect(result).toEqual({
      isError: true,
      text: 'Lily already added a plant from a create_plant call with these arguments in the last 24 hours, so it added nothing. list_plants shows it. To add another identical plant, call create_plant again with a different name.',
    })
  })
})
