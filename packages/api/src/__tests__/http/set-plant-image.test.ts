import { BunFileSystem } from '@effect/platform-bun'
import { createTestPlant } from '@lily/api/__tests__/fixtures/plants'
import {
  PlatformLive,
  RealAuthenticationLive,
  tokenFor,
  userId,
} from '@lily/api/__tests__/http/real-authentication'
import { createMockAiService } from '@lily/api/__tests__/mocks/ai.service'
import { createInMemoryCanopy } from '@lily/api/__tests__/mocks/canopy'
import { createMockCanopyRepository } from '@lily/api/__tests__/mocks/canopy.repository'
import { createInMemoryCare } from '@lily/api/__tests__/mocks/care'
import { createMockDelegationRepository } from '@lily/api/__tests__/mocks/delegation.repository'
import { createMockEventBus } from '@lily/api/__tests__/mocks/event-bus'
import { createMockFileService } from '@lily/api/__tests__/mocks/file.service'
import {
  createInMemoryGCS,
  mockPublicUrl,
} from '@lily/api/__tests__/mocks/gcs.service'
import { MockLimitCheckerLive } from '@lily/api/__tests__/mocks/limit-checker'
import { createMockPlantRepository } from '@lily/api/__tests__/mocks/plant.repository'
import { createMockPlantCreateKeyRepository } from '@lily/api/__tests__/mocks/plant-create-key.repository'
import { createMockRareIdentificationRepository } from '@lily/api/__tests__/mocks/rare-identification.repository'
import { createMockRoomRepository } from '@lily/api/__tests__/mocks/room.repository'
import { createMockScanRepository } from '@lily/api/__tests__/mocks/scan.repository'
import { createMockStoredRefRepository } from '@lily/api/__tests__/mocks/stored-ref.repository'
import { createMockUsageTracker } from '@lily/api/__tests__/mocks/usage-tracker'
import { Api } from '@lily/api/api'
import { PlantsApiLive } from '@lily/api/services/plants/handlers'
import { API_PREFIX } from '@lily/shared'
import { Layer } from 'effect'
import { HttpRouter } from 'effect/http'
import { HttpApi, HttpApiBuilder } from 'effect/http-api'
import { afterEach, describe, expect, it } from 'vitest'

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46])
const HTML = new TextEncoder().encode('<!doctype html><p>not a photo</p>')

const disposals: Array<() => Promise<void>> = []

afterEach(async () => {
  await Promise.all(disposals.splice(0).map((dispose) => dispose()))
})

/** One plant whose primary photo is `old`, stored in the plant's folder. */
const worldWith = (overrides: Parameters<typeof createTestPlant>[0] = {}) => {
  const id = crypto.randomUUID()
  const oldKey = `plants/${id}/old.jpg`
  const old = mockPublicUrl(oldKey)
  const plant = createTestPlant({ id, userId, imageUrl: old, ...overrides })
  const rows = [plant]
  const gcs = createInMemoryGCS()
  gcs.objects.plant.add(oldKey)
  const web = HttpRouter.toWebHandler(
    HttpApiBuilder.layer(HttpApi.make('Api').add(Api.groups.plants)).pipe(
      Layer.provide(PlantsApiLive(Api)),
      Layer.provide(RealAuthenticationLive),
      HttpRouter.provideRequest(
        Layer.mergeAll(
          createMockStoredRefRepository({ plant: [old] }),
          createMockRoomRepository([]),
          createMockPlantCreateKeyRepository(),
          createMockPlantRepository({ plants: rows, sharesPlantsArray: true }),
          createMockCanopyRepository(),
          createMockRareIdentificationRepository([]),
          gcs.layer,
          createMockEventBus(),
          createInMemoryCanopy().layer,
          MockLimitCheckerLive,
          createInMemoryCare([], { plantRows: rows }).layer,
          createMockAiService(),
          createMockDelegationRepository({}),
          createMockFileService,
          createMockScanRepository,
          createMockUsageTracker({ limitReached: false }),
          BunFileSystem.layer
        )
      ),
      Layer.provide(PlatformLive)
    ),
    { disableLogger: true }
  )
  disposals.push(web.dispose)

  const setImage = async (
    token: string,
    bytes: Uint8Array<ArrayBuffer> = JPEG
  ) => {
    const form = new FormData()
    form.append('image', new File([bytes], 'fern.jpg', { type: 'image/jpeg' }))
    const response = await web.handler(
      new Request(`http://lily.test${API_PREFIX}/plants/${id}/image`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      })
    )
    return {
      status: response.status,
      challenge: response.headers.get('www-authenticate'),
      body: await response.json().catch(() => null),
    }
  }

  const photoCount = async () => {
    const response = await web.handler(
      new Request(`http://lily.test${API_PREFIX}/plants/${id}/photos`, {
        headers: { Authorization: `Bearer ${await tokenFor()}` },
      })
    )
    const { total }: { total: number } = await response.json()
    return total
  }

  return {
    old,
    oldKey,
    setImage,
    photoCount,
    imageUrl: () => rows[0]?.imageUrl,
    stored: () => [...gcs.objects.plant],
  }
}

describe('PUT /plants/:id/image', () => {
  it('makes the photo the primary photo of a photos:write connection, deletes the one it replaces, and adds no gallery photo', async () => {
    const world = worldWith()

    const result = await world.setImage(await tokenFor(['photos:write']))

    expect(result.status, JSON.stringify(result.body)).toBe(200)
    const [stored] = world.stored()
    expect(world.stored()).toHaveLength(1)
    expect(stored).toMatch(/^plants\/[0-9a-f-]+\/.+\.jpg$/)
    expect(world.imageUrl()).toBe(mockPublicUrl(stored ?? ''))
    expect(result.body).toMatchObject({ imageUrl: world.imageUrl() })
    expect(await world.photoCount()).toBe(0)
  })

  it('refuses a connection with plants:write but not photos:write, and stores nothing', async () => {
    const world = worldWith()

    const result = await world.setImage(
      await tokenFor(['plants:read', 'plants:write'])
    )

    expect(result).toMatchObject({
      status: 403,
      challenge: 'Bearer error="insufficient_scope", scope="photos:write"',
      body: { _tag: 'InsufficientScopeError', required: 'photos:write' },
    })
    expect({ imageUrl: world.imageUrl(), stored: world.stored() }).toEqual({
      imageUrl: world.old,
      stored: [world.oldKey],
    })
  })

  it("answers a plant of someone else's as not found, and stores nothing", async () => {
    const world = worldWith({
      userId: 'user-stranger',
      createdByUserId: 'user-stranger',
    })

    const result = await world.setImage(await tokenFor(['photos:write']))

    expect(result).toMatchObject({
      status: 404,
      body: { _tag: 'PlantNotFoundError' },
    })
    expect({ imageUrl: world.imageUrl(), stored: world.stored() }).toEqual({
      imageUrl: world.old,
      stored: [world.oldKey],
    })
  })

  it('refuses a plant in the cemetery, and stores nothing', async () => {
    const world = worldWith({ diedAt: new Date('2026-11-01') })

    const result = await world.setImage(await tokenFor(['photos:write']))

    expect(result).toMatchObject({
      status: 409,
      body: { _tag: 'PlantIsDeadError' },
    })
    expect({ imageUrl: world.imageUrl(), stored: world.stored() }).toEqual({
      imageUrl: world.old,
      stored: [world.oldKey],
    })
  })

  it('refuses a file that is not an image, and keeps the photo', async () => {
    const world = worldWith()

    const result = await world.setImage(await tokenFor(['photos:write']), HTML)

    expect(result).toMatchObject({
      status: 400,
      body: { _tag: 'InvalidImageError' },
    })
    expect({ imageUrl: world.imageUrl(), stored: world.stored() }).toEqual({
      imageUrl: world.old,
      stored: [world.oldKey],
    })
  })
})
