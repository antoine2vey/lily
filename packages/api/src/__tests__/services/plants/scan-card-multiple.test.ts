import { createMockAiService } from '@lily/api/__tests__/mocks/ai.service'
import { createMockEventBus } from '@lily/api/__tests__/mocks/event-bus'
import { createMockFileService } from '@lily/api/__tests__/mocks/file.service'
import { createMockFileSystem } from '@lily/api/__tests__/mocks/file-system'
import { createMockGCSService } from '@lily/api/__tests__/mocks/gcs.service'
import { MockLimitCheckerLive } from '@lily/api/__tests__/mocks/limit-checker'
import { createMockRareIdentificationRepository } from '@lily/api/__tests__/mocks/rare-identification.repository'
import { createMockScanRepository } from '@lily/api/__tests__/mocks/scan.repository'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { MockUsageTrackerLive } from '@lily/api/__tests__/mocks/usage-tracker'
import type { AppEvent } from '@lily/api/events'
import { scanCardMultiple } from '@lily/api/services/plants/endpoints/scan-card-multiple'
import { Effect, Layer } from 'effect'
import type { PersistedFile } from 'effect/http/Multipart'
import { describe, expect, it } from 'vitest'

describe('scanCardMultiple', () => {
  const createMockFile = (name: string): PersistedFile =>
    ({
      _tag: 'PersistedFile',
      key: 'images',
      name,
      contentType: 'image/jpeg',
      path: `/tmp/${name}`,
    }) as unknown as PersistedFile

  it('should publish a single PlantScanned event', async () => {
    const publishedEvents: AppEvent[] = []
    const layer = Layer.mergeAll(
      createMockAiService(),
      createMockGCSService(),
      createMockFileService,
      createMockFileSystem(),
      createMockEventBus({ publishedEvents }),
      createMockCurrentUser({ id: 'user-1' }),
      createMockRareIdentificationRepository(),
      createMockScanRepository,
      MockLimitCheckerLive,
      MockUsageTrackerLive
    )

    const files = [createMockFile('card1.jpg'), createMockFile('card2.jpg')]
    await Effect.runPromise(
      scanCardMultiple(files, 'en').pipe(Effect.provide(layer))
    )

    expect(publishedEvents).toHaveLength(1)
    expect(publishedEvents[0]).toMatchObject({
      _tag: 'PlantScanned',
      userId: 'user-1',
    })
  })
})
