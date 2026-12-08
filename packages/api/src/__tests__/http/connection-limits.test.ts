import { BunFileSystem } from '@effect/platform-bun'
import { createTestPlant } from '@lily/api/__tests__/fixtures/plants'
import { createTestUser, mockUsers } from '@lily/api/__tests__/fixtures/users'
import {
  PlatformLive,
  RealAuthenticationLive,
  tokenFor,
  userId,
} from '@lily/api/__tests__/http/real-authentication'
import { createInMemoryAbsence } from '@lily/api/__tests__/mocks/absence'
import { createMockAiService } from '@lily/api/__tests__/mocks/ai.service'
import { createInMemoryCanopy } from '@lily/api/__tests__/mocks/canopy'
import { createMockCanopyRepository } from '@lily/api/__tests__/mocks/canopy.repository'
import { createInMemoryCare } from '@lily/api/__tests__/mocks/care'
import { createMockDelegationRepository } from '@lily/api/__tests__/mocks/delegation.repository'
import { createMockEventBus } from '@lily/api/__tests__/mocks/event-bus'
import { createMockFileService } from '@lily/api/__tests__/mocks/file.service'
import { createInMemoryGCS } from '@lily/api/__tests__/mocks/gcs.service'
import { MockLimitCheckerLive } from '@lily/api/__tests__/mocks/limit-checker'
import { MockOutboxLive } from '@lily/api/__tests__/mocks/outbox'
import { createMockPlantRepository } from '@lily/api/__tests__/mocks/plant.repository'
import { createMockPlantCreateKeyRepository } from '@lily/api/__tests__/mocks/plant-create-key.repository'
import { createMockRareIdentificationRepository } from '@lily/api/__tests__/mocks/rare-identification.repository'
import { createMockRoomRepository } from '@lily/api/__tests__/mocks/room.repository'
import { createMockScanRepository } from '@lily/api/__tests__/mocks/scan.repository'
import { MockSqlClientLive } from '@lily/api/__tests__/mocks/sql-client'
import { createMockStoredRefRepository } from '@lily/api/__tests__/mocks/stored-ref.repository'
import { createMockUsageTracker } from '@lily/api/__tests__/mocks/usage-tracker'
import { createMockUserRepository } from '@lily/api/__tests__/mocks/user.repository'
import { Api } from '@lily/api/api'
import { PlantsApiLive } from '@lily/api/services/plants/handlers'
import { RoomsApiLive } from '@lily/api/services/rooms/handlers'
import { VacationApiLive } from '@lily/api/services/vacation/handlers'
import { API_PREFIX } from '@lily/shared'
import { CATALOG, type CatalogEntry } from '@lily/shared/plant-catalog'
import { Layer } from 'effect'
import { HttpRouter } from 'effect/http'
import { HttpApi, HttpApiBuilder } from 'effect/http-api'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const DAY = 24 * 60 * 60 * 1000
const plant = createTestPlant({ id: crypto.randomUUID(), userId })
const rows = [plant]

const makeHandler = () =>
  HttpRouter.toWebHandler(
    HttpApiBuilder.layer(
      HttpApi.make('Api')
        .add(Api.groups.plants)
        .add(Api.groups.rooms)
        .add(Api.groups.vacation)
    ).pipe(
      Layer.provide(PlantsApiLive(Api)),
      Layer.provide(RoomsApiLive(Api)),
      Layer.provide(VacationApiLive(Api)),
      Layer.provide(RealAuthenticationLive),
      HttpRouter.provideRequest(
        Layer.mergeAll(
          createMockStoredRefRepository(),
          createMockRoomRepository([]),
          createMockPlantCreateKeyRepository(),
          createMockPlantRepository({ plants: rows, sharesPlantsArray: true }),
          createMockCanopyRepository(),
          createMockRareIdentificationRepository([]),
          createInMemoryGCS().layer,
          createMockEventBus(),
          createInMemoryCanopy().layer,
          MockLimitCheckerLive,
          createInMemoryCare([], { plantRows: rows }).layer,
          createMockAiService(),
          createMockDelegationRepository({}),
          createMockFileService,
          createMockScanRepository,
          createMockUsageTracker({ limitReached: false }),
          createInMemoryAbsence({ users: [createTestUser({ id: userId })] })
            .layer,
          createMockUserRepository([...mockUsers]),
          MockSqlClientLive,
          MockOutboxLive,
          BunFileSystem.layer
        )
      ),
      Layer.provide(PlatformLive)
    ),
    { disableLogger: true }
  )

interface Call {
  readonly method: 'POST' | 'PUT'
  readonly path: string
  readonly body: object
  readonly multipart?: boolean
}

const updatePlant = (data: object): Call => ({
  method: 'PUT',
  path: `/plants/${plant.id}`,
  body: data,
  multipart: true,
})

const createPlant = (fields: object): Call => ({
  method: 'POST',
  path: '/plants',
  body: {
    name: 'Fern',
    wateringFrequencyDays: 7,
    luxNeeded: 1000,
    petToxicityRating: 0,
    ...fields,
  },
})

const care = (fields: object): Call => ({
  method: 'POST',
  path: `/plants/${plant.id}/care`,
  body: { careType: 'misting', ...fields },
})

const createRoom = (fields: object): Call => ({
  method: 'POST',
  path: '/rooms',
  body: { name: 'Den', ...fields },
})

const setVacation = (startDaysAgo: number): Call => ({
  method: 'PUT',
  path: '/vacation',
  body: {
    startDate: new Date(Date.now() - startDaysAgo * DAY).toISOString(),
    endDate: new Date(Date.now() + 2 * DAY).toISOString(),
  },
})

const INTERVAL = 'A care interval is a whole number of days from 1 to 1095'

/** Each product limit, a request that breaks it, and what a connection reads. */
const PRODUCT_LIMITS: ReadonlyArray<
  readonly [string, Call, { readonly _tag: string; readonly message: string }]
> = [
  [
    'an interval past three years on an edit',
    updatePlant({ wateringFrequencyDays: 1096 }),
    {
      _tag: 'ConnectionLimitError',
      message: `wateringFrequencyDays: ${INTERVAL}`,
    },
  ],
  [
    'a fraction of a day on an edit',
    updatePlant({ mistingFrequencyDays: 3.5 }),
    {
      _tag: 'ConnectionLimitError',
      message: `mistingFrequencyDays: ${INTERVAL}`,
    },
  ],
  [
    'an old plant saved whole, with every field past a limit',
    updatePlant({
      name: 'a'.repeat(300),
      description: 'd'.repeat(6000),
      category: 'c'.repeat(150),
      repottingFrequencyDays: 4000,
      potWidthCm: 2000,
    }),
    {
      _tag: 'ConnectionLimitError',
      message: 'name: A plant name has 1 to 200 characters, not only spaces',
    },
  ],
  [
    'a fertilization interval past three years on an edit',
    updatePlant({ fertilizationFrequencyDays: 1096 }),
    {
      _tag: 'ConnectionLimitError',
      message: `fertilizationFrequencyDays: ${INTERVAL}`,
    },
  ],
  [
    'a repotting interval past three years on an edit',
    updatePlant({ repottingFrequencyDays: 1096 }),
    {
      _tag: 'ConnectionLimitError',
      message: `repottingFrequencyDays: ${INTERVAL}`,
    },
  ],
  [
    'a pot wider than 1000 cm on an edit',
    updatePlant({ potWidthCm: 1001 }),
    {
      _tag: 'ConnectionLimitError',
      message: 'potWidthCm: A pot size is from 0 to 1000 cm',
    },
  ],
  [
    'a pot taller than 1000 cm on a new plant',
    createPlant({ potHeightCm: 1001 }),
    {
      _tag: 'ConnectionLimitError',
      message: 'potHeightCm: A pot size is from 0 to 1000 cm',
    },
  ],
  [
    'a blank name on an edit',
    updatePlant({ name: '   ' }),
    {
      _tag: 'ConnectionLimitError',
      message: 'name: A plant name has 1 to 200 characters, not only spaces',
    },
  ],
  [
    'a description past 5000 characters on an edit',
    updatePlant({ description: 'd'.repeat(5001) }),
    {
      _tag: 'ConnectionLimitError',
      message: 'description: A plant description has at most 5000 characters',
    },
  ],
  [
    'a category past 100 characters on an edit',
    updatePlant({ category: 'c'.repeat(101) }),
    {
      _tag: 'ConnectionLimitError',
      message: 'category: A plant category has at most 100 characters',
    },
  ],
  [
    'a negative pot on an edit',
    updatePlant({ potHeightCm: -3 }),
    {
      _tag: 'ConnectionLimitError',
      message: 'potHeightCm: A pot size is from 0 to 1000 cm',
    },
  ],
  [
    'a fraction of a day from an AI scan on a new plant',
    createPlant({ wateringFrequencyDays: 3.5 }),
    {
      _tag: 'ConnectionLimitError',
      message: `wateringFrequencyDays: ${INTERVAL}`,
    },
  ],
  [
    'a description past 5000 characters on a new plant',
    createPlant({ description: 'd'.repeat(5001) }),
    {
      _tag: 'ConnectionLimitError',
      message: 'description: A plant description has at most 5000 characters',
    },
  ],
  [
    'a negative optional interval on a new plant',
    createPlant({ fertilizationFrequencyDays: -5 }),
    {
      _tag: 'ConnectionLimitError',
      message: `fertilizationFrequencyDays: ${INTERVAL}, or 0 for none`,
    },
  ],
  [
    'a care note past 2000 characters',
    care({ notes: 'n'.repeat(2001) }),
    {
      _tag: 'ConnectionLimitError',
      message: 'notes: A care note has at most 2000 characters',
    },
  ],
  [
    'a room name past 100 characters',
    createRoom({ name: 'r'.repeat(101) }),
    {
      _tag: 'ConnectionLimitError',
      message: 'name: A room name has 1 to 100 characters, not only spaces',
    },
  ],
  [
    'a room icon past 16 units',
    createRoom({ icon: 'i'.repeat(17) }),
    {
      _tag: 'ConnectionLimitError',
      message: 'icon: A room icon is one emoji, 1 to 16 UTF-16 units',
    },
  ],
  [
    'a vacation that started 300 days ago',
    setVacation(300),
    {
      _tag: 'VacationDateError',
      message: 'Start date must be today or later',
    },
  ],
]

/** A species' care from Lily's catalog, with `none` for a care it does not take. */
const careOf = (species: CatalogEntry, none: 0 | null) => ({
  wateringFrequencyDays: species.wateringFrequencyDays,
  fertilizationFrequencyDays: species.fertilizationFrequencyDays ?? none,
  mistingFrequencyDays: species.mistingFrequencyDays ?? none,
  repottingFrequencyDays: species.repottingFrequencyDays ?? none,
})

/** Every species of Lily's catalog, as a connection adds it and edits it. */
const CATALOG_PLANTS: ReadonlyArray<readonly [string, Call, Call]> =
  CATALOG.map((species) => [
    species.scientificName,
    createPlant({
      name: species.translations.en.name,
      description: species.translations.en.description,
      category: species.category,
      ...careOf(species, 0),
    }),
    updatePlant(careOf(species, null)),
  ])

/** Bounds that turned a 500 into a 400, for every caller. */
const SAFETY_LIMITS: ReadonlyArray<readonly [string, Call]> = [
  ['an interval of 1e12 days', updatePlant({ mistingFrequencyDays: 1e12 })],
  ['a room ID that is not a UUID', updatePlant({ roomId: 'not-a-uuid' })],
  [
    'a new plant in a room that is not a UUID',
    createPlant({ roomId: 'kitchen' }),
  ],
  ['a luminosity of 1e12', createRoom({ luminosity: 1e12 })],
  ['a NUL character in a room name', createRoom({ name: 'Den\u0000' })],
  ['a NUL character in a plant name', createPlant({ name: 'Fern\u0000' })],
  [
    'a NUL character in an edited description',
    updatePlant({ description: 'Shade\u0000' }),
  ],
  ['a NUL character in a care note', care({ notes: 'Watered\u0000' })],
]

describe('the limits a write keeps, through Authentication', () => {
  let web: ReturnType<typeof makeHandler>
  let app: string
  let connection: string

  const send = async (call: Call, token: string) => {
    const body = call.multipart
      ? (() => {
          const form = new FormData()
          form.append('data', JSON.stringify(call.body))
          return form
        })()
      : JSON.stringify(call.body)
    const response = await web.handler(
      new Request(`http://lily.test${API_PREFIX}${call.path}`, {
        method: call.method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(call.multipart ? {} : { 'Content-Type': 'application/json' }),
        },
        body,
      })
    )
    return {
      status: response.status,
      body: await response.json().catch(() => null),
    }
  }

  beforeAll(async () => {
    app = await tokenFor()
    connection = await tokenFor([
      'plants:read',
      'plants:write',
      'account:write',
    ])
  })

  beforeEach(() => {
    web = makeHandler()
  })

  afterEach(async () => {
    await web.dispose()
  })

  it.each(PRODUCT_LIMITS)('takes %s from the app', async (_, call) => {
    const result = await send(call, app)

    expect(result.status, JSON.stringify(result.body)).toBeLessThan(300)
  })

  it.each(PRODUCT_LIMITS)(
    'refuses %s from a connection with a 400 naming the limit',
    async (_, call, refusal) => {
      expect(await send(call, connection)).toEqual({
        status: 400,
        body: refusal,
      })
    }
  )

  it.each([
    ['a new plant', createPlant({ repottingFrequencyDays: 1095 })],
    ['an edit', updatePlant({ repottingFrequencyDays: 1095 })],
  ])(
    'takes the three years of repotting Lily suggests for a slow grower on %s from a connection',
    async (_, call) => {
      const result = await send(call, connection)
      expect(result.status, JSON.stringify(result.body)).toBeLessThan(300)
    }
  )

  it.each(CATALOG_PLANTS)(
    "takes the catalog's %s from a connection, new and edited",
    async (_, created, edited) => {
      for (const call of [created, edited]) {
        const result = await send(call, connection)
        expect(result.status, JSON.stringify(result.body)).toBeLessThan(300)
      }
    }
  )

  it.each(SAFETY_LIMITS)(
    'refuses %s from the app and from a connection',
    async (_, call) => {
      expect((await send(call, app)).status).toBe(400)
      expect((await send(call, connection)).status).toBe(400)
    }
  )
})
