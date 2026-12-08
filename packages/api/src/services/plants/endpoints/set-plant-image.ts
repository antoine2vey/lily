import type { PlantPermit } from '@lily/api/kernel/permit'
import type { PlantWithRoom } from '@lily/api/repositories/plant.repository'
import { updatePlant } from '@lily/api/services/plants/endpoints/update-plant'
import { PlantIsDeadError } from '@lily/shared/errors/plant'
import { Effect } from 'effect'
import type { PersistedFile } from 'effect/http/Multipart'

/**
 * Replaces the plant's primary photo, the one its card shows, through the
 * image path of `updatePlant`, which deletes the photo it replaces once the
 * write commits. The gallery is left alone.
 */
export const setPlantImage = (
  plant: PlantWithRoom,
  permit: PlantPermit<'edit'>,
  image: PersistedFile
) =>
  plant.diedAt === null
    ? updatePlant(plant, permit, { id: plant.id }, image).pipe(
        // A request without a room ID never looks a room up.
        Effect.catchTag('RoomNotFoundError', Effect.die)
      )
    : Effect.fail(new PlantIsDeadError({ plantId: plant.id }))
