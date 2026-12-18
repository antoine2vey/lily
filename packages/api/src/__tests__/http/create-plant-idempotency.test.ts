import { createMockAiService } from '@lily/api/__tests__/mocks/ai.service'
import { AuthenticationByUserIdLive } from '@lily/api/__tests__/mocks/auth'
import { createInMemoryCanopy } from '@lily/api/__tests__/mocks/canopy'
import { createMockCanopyRepository } from '@lily/api/__tests__/mocks/canopy.repository'
import { createInMemoryCare } from '@lily/api/__tests__/mocks/care'
import { createMockDelegationRepository } from '@lily/api/__tests__/mocks/delegation.repository'
import { createMockEventBus } from '@lily/api/__tests__/mocks/event-bus'
import { createMockFileService } from '@lily/api/__tests__/mocks/file.service'
import {
  createInMemoryGCS,
  MOCK_BUCKET_NAMES,
} from '@lily/api/__tests__/mocks/gcs.service'
import { createMockLimitChecker } from '@lily/api/__tests__/mocks/limit-checker'
import { createMockPlantRepository } from '@lily/api/__tests__/mocks/plant.repository'
import { createMockPlantCreateKeyRepository } from '@lily/api/__tests__/mocks/plant-create-key.repository'
import { createMockRareIdentificationRepository } from '@lily/api/__tests__/mocks/rare-identification.repository'
import { createMockRoomRepository } from '@lily/api/__tests__/mocks/room.repository'
import { createMockScanRepository } from '@lily/api/__tests__/mocks/scan.repository'
import { createMockStoredRefRepository } from '@lily/api/__tests__/mocks/stored-ref.repository'
import { createMockUsageTracker } from '@lily/api/__tests__/mocks/usage-tracker'
import { Api } from '@lily/api/api'
import type { AppEvent } from '@lily/api/events'
import { GCSService } from '@lily/api/services/file/gcs'
import { PlantsApiLive } from '@lily/api/services/plants/handlers'
import type { plants } from '@lily/db/schema'
import { API_PREFIX } from '@lily/shared'
import { mintStoredRef } from '@lily/shared/services/file/stored-ref-mint'
import { Array, Effect, FileSystem, Layer, Path } from 'effect'
import { Etag, HttpPlatform, HttpRouter } from 'effect/http'
import { HttpApi, HttpApiBuilder } from 'effect/http-api'
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

const alex = 'user-alex'
const scanKey = `users/${alex}/detect/rare-scan.jpg`
const scanUrl = `https://storage.googleapis.com/${MOCK_BUCKET_NAMES.ai}/${scanKey}?X-Goog-Signature=abc`

const fern = {
  name: 'Fern',
  wateringFrequencyDays: 7,
  luxNeeded: 2000,
  petToxicityRating: 1,
}

const TestApi = HttpApi.make('Api').add(Api.groups.plants)

const rows: Array<typeof plants.$inferSelect> = []
const publishedEvents: AppEvent[] = []
const gcs = createInMemoryGCS()
gcs.objects.ai.add(scanKey)
const limit = { reached: false }
const storage = { hangs: false }
const HangingGCS = Layer.succeed(
  GCSService,
  GCSService.of({
    ...gcs.service,
    publish: (key, folder) =>
      storage.hangs ? Effect.never : gcs.service.publish(key, folder),
  })
)

const DependenciesLive = Layer.mergeAll(
  createMockStoredRefRepository(),
  createMockRoomRepository([]),
  createMockPlantRepository({ plants: rows, sharesPlantsArray: true }),
  createMockPlantCreateKeyRepository(),
  createMockCanopyRepository(),
  createMockRareIdentificationRepository([
    { userId: alex, imageUrl: mintStoredRef(scanUrl) },
  ]),
  HangingGCS,
  createMockEventBus({ publishedEvents }),
  createInMemoryCanopy().layer,
  createMockLimitChecker({ plantLimitReached: () => limit.reached }),
  createInMemoryCare([], { plantRows: rows }).layer,
  createMockAiService(),
  createMockDelegationRepository({}),
  createMockFileService,
  createMockScanRepository,
  createMockUsageTracker({ limitReached: false }),
  FileSystem.layerNoop({})
)

const PlatformLive = Layer.mergeAll(
  Path.layer,
  Etag.layer,
  HttpPlatform.layer
).pipe(Layer.provideMerge(FileSystem.layerNoop({})))

const makeHandler = () =>
  HttpRouter.toWebHandler(
    HttpApiBuilder.layer(TestApi).pipe(
      Layer.provide(PlantsApiLive(Api)),
      Layer.provide(AuthenticationByUserIdLive),
      HttpRouter.provideRequest(DependenciesLive),
      Layer.provide(PlatformLive)
    ),
    { disableLogger: true }
  )

describe('creating a plant over HTTP with an Idempotency-Key', () => {
  let web: ReturnType<typeof makeHandler>

  const create = async (body: object, key?: string) => {
    const res = await web.handler(
      new Request(`http://lily.test${API_PREFIX}/plants`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${alex}`,
          'Content-Type': 'application/json',
          ...(key === undefined ? {} : { 'Idempotency-Key': key }),
        },
        body: JSON.stringify(body),
      })
    )
    const text = await res.text()
    const json: { id?: string; _tag?: string; imageUrl?: string } =
      JSON.parse(text)
    return {
      status: res.status,
      replayed: res.headers.get('idempotent-replayed'),
      body: json,
    }
  }

  const rareEvents = () =>
    Array.filter(
      publishedEvents,
      (event) => event._tag === 'RarePlantIdentified'
    )

  beforeAll(() => {
    web = makeHandler()
  })

  beforeEach(() => {
    rows.length = 0
    publishedEvents.length = 0
    gcs.objects.plant.clear()
    limit.reached = false
    storage.hangs = false
  })

  afterAll(async () => {
    await web.dispose()
  })

  it('answers a repeated create with the first plant and adds one plant', async () => {
    const first = await create(fern, 'key-repeat')
    const second = await create(fern, 'key-repeat')

    expect({
      statuses: [first.status, second.status],
      sameId: second.body.id === first.body.id,
      replayed: [first.replayed, second.replayed],
      plants: rows.length,
    }).toEqual({
      statuses: [201, 201],
      sameId: true,
      replayed: [null, 'true'],
      plants: 1,
    })
  })

  it('replays a repeated create whose body lists its fields in another order', async () => {
    const first = await create(fern, 'key-reordered')
    const { name, ...rest } = fern
    const second = await create({ ...rest, name }, 'key-reordered')

    expect({
      status: second.status,
      id: second.body.id,
      plants: rows.length,
    }).toEqual({ status: 201, id: first.body.id, plants: 1 })
  })

  it('refuses the key sent again with another body, and adds nothing', async () => {
    await create(fern, 'key-reused')
    const other = await create({ ...fern, name: 'Monstera' }, 'key-reused')

    expect({
      status: other.status,
      tag: other.body._tag,
      plants: Array.map(rows, (row) => row.name),
    }).toEqual({
      status: 422,
      tag: 'IdempotencyKeyReusedError',
      plants: ['Fern'],
    })
  })

  it('adds a plant per create sent without the header', async () => {
    const first = await create(fern)
    const second = await create(fern)

    expect({
      statuses: [first.status, second.status],
      distinct: first.body.id !== second.body.id,
      plants: rows.length,
    }).toEqual({ statuses: [201, 201], distinct: true, plants: 2 })
  })

  it('answers the first plant to a replay once the user reaches the plant limit', async () => {
    const first = await create(fern, 'key-at-limit')
    limit.reached = true
    const replay = await create(fern, 'key-at-limit')

    expect({
      status: replay.status,
      id: replay.body.id,
      plants: rows.length,
    }).toEqual({ status: 201, id: first.body.id, plants: 1 })
  })

  it('publishes the scan photo and RarePlantIdentified once for a replayed create', async () => {
    const withScan = { ...fern, imageUrl: scanUrl }
    const first = await create(withScan, 'key-scan')
    const replay = await create(withScan, 'key-scan')

    expect({
      ids: [first.body.id, replay.body.id],
      imageUrls: [first.body.imageUrl, replay.body.imageUrl],
      published: gcs.objects.plant.size,
      rare: rareEvents(),
    }).toEqual({
      ids: [first.body.id, first.body.id],
      imageUrls: [first.body.imageUrl, first.body.imageUrl],
      published: 1,
      rare: [
        { _tag: 'RarePlantIdentified', userId: alex, plantId: first.body.id },
      ],
    })
  })

  it("creates a new plant when the keyed plant is no longer the caller's to see", async () => {
    const first = await create(fern, 'key-lost')
    const keyed = Array.findFirst(rows, (row) => row.id === first.body.id)
    if (keyed._tag === 'None') throw new Error('no keyed plant')
    Object.assign(keyed.value, { userId: null, canopyId: 'canopy-stranger' })

    const retry = await create(fern, 'key-lost')

    expect({
      status: retry.status,
      replayed: retry.replayed,
      newPlant: retry.body.id !== first.body.id,
      plants: rows.length,
    }).toEqual({ status: 201, replayed: null, newPlant: true, plants: 2 })
  })

  it('creates a new plant when the keyed plant died', async () => {
    const first = await create(fern, 'key-dead')
    const death = await web.handler(
      new Request(
        `http://lily.test${API_PREFIX}/plants/${first.body.id}/death`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${alex}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ cause: 'overwatering' }),
        }
      )
    )

    const again = await create(fern, 'key-dead')

    expect({
      death: death.status,
      status: again.status,
      replayed: again.replayed,
      newPlant: again.body.id !== first.body.id,
      plants: rows.length,
    }).toEqual({
      death: 200,
      status: 201,
      replayed: null,
      newPlant: true,
      plants: 2,
    })
  })

  it('finishes the photo and the award on a retry when the first create stopped after its commit', async () => {
    const withScan = { ...fern, imageUrl: scanUrl }
    storage.hangs = true
    void create(withScan, 'key-stopped')
    await vi.waitFor(() => expect(rows.length).toBe(1))
    storage.hangs = false

    const retry = await create(withScan, 'key-stopped')
    const again = await create(withScan, 'key-stopped')

    expect({
      replayed: [retry.replayed, again.replayed],
      ids: [retry.body.id, again.body.id],
      imageUrls: [retry.body.imageUrl, again.body.imageUrl],
      published: gcs.objects.plant.size,
      rare: rareEvents().length,
      plants: rows.length,
    }).toEqual({
      replayed: ['true', 'true'],
      ids: [rows[0]?.id, rows[0]?.id],
      imageUrls: [
        expect.stringContaining(`/plants/${rows[0]?.id}/`),
        retry.body.imageUrl,
      ],
      published: 1,
      rare: 1,
      plants: 1,
    })
  })
})
