import type { Canopy } from '@lily/api/contexts/canopy'
import { EntityMutationDefect } from '@lily/api/errors/defects'
import type { Outbox } from '@lily/api/kernel/outbox'
import type { CanopyRepository } from '@lily/api/repositories/canopy.repository'
import { RoomRepository } from '@lily/api/repositories/room.repository'
import { CurrentUser } from '@lily/api/services/auth/middleware'
import {
  canopyOwnerOf,
  withOwnerLock,
} from '@lily/api/services/plants/helpers/owner-lock'
import {
  type CanopyNotFoundError,
  type PlantOwner,
  ROOMS_PER_OWNER_MAX,
  type Room,
  type RoomCreateRequest,
  RoomLimitReachedError,
} from '@lily/shared'
import { Effect } from 'effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import type { SqlError } from 'effect/sql/SqlError'

export const createRoom = (
  request: RoomCreateRequest
): Effect.Effect<
  Room,
  SqlError | CanopyNotFoundError | RoomLimitReachedError,
  | RoomRepository
  | CurrentUser
  | CanopyRepository
  | Canopy
  | SqlClient.SqlClient
  | Outbox
> =>
  Effect.gen(function* () {
    const repo = yield* RoomRepository
    const { id: userId } = yield* CurrentUser

    const owner: PlantOwner =
      request.owner === 'canopy'
        ? yield* canopyOwnerOf(userId)
        : { _tag: 'User', userId }

    const room = yield* withOwnerLock(owner)(() =>
      Effect.gen(function* () {
        if ((yield* repo.countByOwner(owner)) >= ROOMS_PER_OWNER_MAX) {
          return yield* new RoomLimitReachedError({
            limit: ROOMS_PER_OWNER_MAX,
            message: `You already have ${ROOMS_PER_OWNER_MAX} rooms, the most Lily keeps. Delete a room before you create another.`,
          })
        }
        const maxOrder = yield* repo.getMaxOrder(owner)
        return yield* repo.create({
          name: request.name,
          icon: request.icon,
          luminosity: request.luminosity,
          orientation: request.orientation,
          isOutdoor: request.isOutdoor,
          order: maxOrder + 1,
          owner,
        })
      })
    )

    if (!room) {
      return yield* Effect.die(
        new EntityMutationDefect({
          message: 'Room create returned null',
          entity: 'room',
          operation: 'create',
        })
      )
    }

    return room
  }).pipe(Effect.withSpan('RoomsService.createRoom'))
