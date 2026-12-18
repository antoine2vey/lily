import { createMockAccountPhotoRepository } from '@lily/api/__tests__/mocks/account-photo.repository'
import { createInMemoryGCS } from '@lily/api/__tests__/mocks/gcs.service'
import { GCSService } from '@lily/api/services/file/gcs'
import { eraseAccountPhotos } from '@lily/api/services/user/helpers/erase-account-photos'
import { failureOf } from '@lily/shared/testing'
import { Effect, Fiber, Layer } from 'effect'
import { TestClock } from 'effect/testing'
import { describe, expect, it } from 'vitest'

describe('eraseAccountPhotos', () => {
  it('gives up with a GCSDeleteError when storage hangs for 2 minutes', async () => {
    const hanging = Layer.effect(
      GCSService,
      Effect.map(GCSService, (service) => ({
        ...service,
        deleteScope: () => Effect.never,
      }))
    ).pipe(Layer.provide(createInMemoryGCS().layer))

    const exit = await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(
          Effect.exit(eraseAccountPhotos('alex'))
        )
        yield* TestClock.adjust('119 seconds')
        const before = fiber.pollUnsafe()
        yield* TestClock.adjust('2 seconds')
        return { before, exit: yield* Fiber.join(fiber) }
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            hanging,
            createMockAccountPhotoRepository(),
            TestClock.layer()
          )
        )
      )
    )

    expect(exit.before).toBeUndefined()
    expect(failureOf(exit.exit)._tag).toBe('GCSDeleteError')
  })
})
