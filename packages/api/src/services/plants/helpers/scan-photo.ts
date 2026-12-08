import { ownerOf } from '@lily/api/repositories/helpers/plant-owner'
import { PlantRepository } from '@lily/api/repositories/plant.repository'
import { GCSService } from '@lily/api/services/file/gcs'
import { plantFolder } from '@lily/api/services/file/stored-object'
import {
  ClientImage,
  readClientImage,
} from '@lily/api/services/helpers/client-image'
import type { PlantCreation } from '@lily/api/services/plants/endpoints/create-plant'
import type { EnhancedPlantCreateRequest } from '@lily/shared/plant'
import { Effect, Struct } from 'effect'

/**
 * Creates a plant from a request whose image may be a scan photo. A scan
 * answers with a signed URL of the private bucket, which expires, so the
 * plant gets a public copy of the caller's own scan photo instead. Any other
 * reference is not the caller's to show and the plant gets no image. A
 * replay publishes nothing, and a resumed create publishes only when the
 * create it resumes stopped before its plant got the copy.
 */
export const withScanPhoto = Effect.fn('PlantsService.withScanPhoto')(
  function* <E, R>(
    request: EnhancedPlantCreateRequest,
    create: (
      request: Omit<EnhancedPlantCreateRequest, 'imageUrl'>
    ) => Effect.Effect<PlantCreation, E, R>
  ) {
    const gcs = yield* GCSService
    const repo = yield* PlantRepository
    if (request.imageUrl === undefined) return yield* create(request)

    const withoutImage = Struct.omit(request, ['imageUrl'])
    const image = yield* readClientImage(request.imageUrl)

    return yield* ClientImage.$match(image, {
      Untrusted: () => create(withoutImage),
      OwnUpload: ({ key }) =>
        Effect.gen(function* () {
          const creation = yield* create(withoutImage)
          if (creation._tag === 'Replayed') return creation
          const { plant } = creation
          const stored = yield* repo.findById(plant.id)
          if (!stored || stored.imageUrl !== null) return creation

          return yield* gcs.publish(key, plantFolder(plant.id)).pipe(
            Effect.tap(({ url }) =>
              repo.update(plant.id, ownerOf(stored), { imageUrl: url })
            ),
            Effect.map(
              ({ url }): PlantCreation => ({
                ...creation,
                plant: { ...plant, imageUrl: url },
              })
            ),
            Effect.catchTag('GCSPublishError', (error) =>
              Effect.as(
                Effect.logError('Plant created without its scan photo', {
                  plantId: plant.id,
                  error,
                }),
                creation
              )
            )
          )
        }),
    })
  }
)
