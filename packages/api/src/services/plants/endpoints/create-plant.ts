import type { Canopy } from '@lily/api/contexts/canopy'
import { PlantLife } from '@lily/api/contexts/care'
import { EntityMutationDefect } from '@lily/api/errors/defects'
import type { Outbox } from '@lily/api/kernel/outbox'
import type { OwnerHeld } from '@lily/api/kernel/owner'
import type { CanopyRepository } from '@lily/api/repositories/canopy.repository'
import type { DelegationRepository } from '@lily/api/repositories/delegation.repository'
import { PlantRepository } from '@lily/api/repositories/plant.repository'
import { PlantCreateKeyRepository } from '@lily/api/repositories/plant-create-key.repository'
import type { RoomRepository } from '@lily/api/repositories/room.repository'
import { CurrentUser } from '@lily/api/services/auth/middleware.types'
import { assertRoomFits } from '@lily/api/services/plants/helpers/assert-room-fits'
import {
  canopyOwnerOf,
  withOwnerLock,
} from '@lily/api/services/plants/helpers/owner-lock'
import { frequencyChanges } from '@lily/api/services/plants/helpers/schedule-frequencies'
import { resolvePlantRole } from '@lily/api/services/plants/helpers/with-plant-access'
import { LimitChecker } from '@lily/api/services/subscriptions/limit-checker'
import type { RoomNotFoundError } from '@lily/shared'
import {
  type CanopyNotFoundError,
  type LimitExceededError,
  luxToSliderValue,
  type PlantOwner,
  Rating,
  wateringRatingFromFrequency,
} from '@lily/shared'
import { IdempotencyKeyReusedError } from '@lily/shared/errors/plant'
import type { UnauthorizedError } from '@lily/shared/errors/user'
import { DEFAULT_HUMIDITY_RATING } from '@lily/shared/indoor-demand'
import type {
  EnhancedPlantCreateRequest,
  IdempotencyKey,
  Plant,
} from '@lily/shared/plant'
import { Clock, Data, Duration, Effect, Option, pipe } from 'effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import type { SqlError } from 'effect/sql/SqlError'

export type PlantCreation = Data.TaggedEnum<{
  /** A new plant, whose photo and award are still to run. */
  Created: { readonly plant: Plant }
  /** The plant of a key whose create stopped before its photo and award ran. */
  Resumed: { readonly plant: Plant }
  /** The plant of a key whose create ran to its end. */
  Replayed: { readonly plant: Plant }
}>

export const PlantCreation = Data.taggedEnum<PlantCreation>()

export interface CreateClaim {
  readonly key: IdempotencyKey
  readonly requestHash: string
}

const KEY_LIFETIME = Duration.hours(24)

const livingVisiblePlant = (plantId: string) =>
  Effect.gen(function* () {
    const repo = yield* PlantRepository
    const plant = yield* repo.findById(plantId)
    if (!plant || plant.diedAt !== null) return Option.none<Plant>()
    return Option.as(yield* resolvePlantRole(plant), plant)
  })

/**
 * Runs `create` once per key: a key the user sent with the same request
 * answers its plant, and one sent with another request is refused. A keyed
 * plant that died, or that the caller can no longer see, counts as gone, and
 * frees the key. Runs under the owner lock, so two creates with one key and
 * one owner never both reach `create`.
 */
const createOnce = <E, R>(
  userId: string,
  { key, requestHash }: CreateClaim,
  create: Effect.Effect<Plant, E, R>
) =>
  Effect.gen(function* () {
    const keys = yield* PlantCreateKeyRepository
    const now = yield* Clock.currentTimeMillis

    yield* keys.deleteOlderThan(
      userId,
      new Date(now - Duration.toMillis(KEY_LIFETIME))
    )
    const prior = yield* keys.find(userId, key)
    if (prior !== null) {
      if (prior.requestHash !== requestHash) {
        return yield* new IdempotencyKeyReusedError()
      }
      const plant = yield* livingVisiblePlant(prior.plantId)
      if (Option.isSome(plant)) {
        return prior.settled
          ? PlantCreation.Replayed({ plant: plant.value })
          : PlantCreation.Resumed({ plant: plant.value })
      }
      yield* keys.forget(userId, key)
    }

    const plant = yield* create
    const claimed = yield* keys.claim({
      userId,
      key,
      requestHash,
      plantId: plant.id,
    })
    if (!claimed) return yield* new IdempotencyKeyReusedError()
    return PlantCreation.Created({ plant })
  })

export const createPlant = (
  request: Omit<EnhancedPlantCreateRequest, 'imageUrl'>,
  claim: Option.Option<CreateClaim> = Option.none()
): Effect.Effect<
  PlantCreation,
  | SqlError
  | IdempotencyKeyReusedError
  | LimitExceededError
  | RoomNotFoundError
  | CanopyNotFoundError
  | UnauthorizedError,
  | PlantRepository
  | PlantCreateKeyRepository
  | CanopyRepository
  | DelegationRepository
  | Canopy
  | RoomRepository
  | PlantLife
  | CurrentUser
  | LimitChecker
  | SqlClient.SqlClient
  | Outbox
> =>
  Effect.gen(function* () {
    const repo = yield* PlantRepository
    const life = yield* PlantLife
    const { id: userId } = yield* CurrentUser
    const limitChecker = yield* LimitChecker

    yield* Effect.annotateCurrentSpan('plant.name', request.name)

    const owner: PlantOwner =
      request.owner === 'canopy'
        ? yield* canopyOwnerOf(userId)
        : { _tag: 'User', userId }

    const insert = (held: OwnerHeld) =>
      Effect.gen(function* () {
        const roomId = yield* assertRoomFits(request.roomId, owner)
        yield* limitChecker.checkPlantLimit(owner)
        const { plantId } = yield* life.plant({
          held,
          by: userId,
          draft: {
            name: request.name,
            description: Option.fromNullishOr(request.description),
            category: Option.fromNullishOr(request.category),
            humidityRating: pipe(
              Option.fromNullishOr(request.humidityRating),
              Option.getOrElse(() => Rating.make(DEFAULT_HUMIDITY_RATING))
            ),
            lightingRating: pipe(
              Option.fromNullishOr(request.lightingRating),
              Option.getOrElse(() =>
                Rating.make(luxToSliderValue(request.luxNeeded))
              )
            ),
            petToxicityRating: request.petToxicityRating,
            wateringRating: pipe(
              Option.fromNullishOr(request.wateringRating),
              Option.getOrElse(() =>
                Rating.make(
                  wateringRatingFromFrequency(request.wateringFrequencyDays)
                )
              )
            ),
            potWidthCm: Option.fromNullishOr(request.potWidthCm),
            potHeightCm: Option.fromNullishOr(request.potHeightCm),
            roomId: Option.fromNullishOr(roomId),
            remindersEnabled: pipe(
              Option.fromNullishOr(request.remindersEnabled),
              Option.getOrElse(() => true)
            ),
          },
          frequencies: frequencyChanges({
            wateringFrequencyDays: request.wateringFrequencyDays,
            fertilizationFrequencyDays:
              request.fertilizationFrequencyDays || undefined,
            mistingFrequencyDays: request.mistingFrequencyDays || undefined,
            repottingFrequencyDays: request.repottingFrequencyDays || undefined,
          }),
        })
        const created = yield* repo.findById(plantId)
        if (!created) {
          return yield* Effect.die(
            new EntityMutationDefect({
              message: 'Created plant not found',
              entity: 'plant',
              operation: 'create',
            })
          )
        }
        return created
      })

    return yield* withOwnerLock(owner)((held) =>
      Option.match(claim, {
        onNone: () =>
          Effect.map(insert(held), (plant) => PlantCreation.Created({ plant })),
        onSome: (claim) => createOnce(userId, claim, insert(held)),
      })
    )
  }).pipe(Effect.withSpan('PlantsService.createPlant'))
