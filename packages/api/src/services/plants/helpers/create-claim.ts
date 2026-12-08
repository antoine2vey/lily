import { createHash } from 'node:crypto'
import { PlantCreateKeyRepository } from '@lily/api/repositories/plant-create-key.repository'
import { CurrentUser } from '@lily/api/services/auth/middleware.types'
import type { CreateClaim } from '@lily/api/services/plants/endpoints/create-plant'
import {
  EnhancedPlantCreateRequest,
  type IdempotencyKey,
} from '@lily/shared/plant'
import { Effect, Option, Schema } from 'effect'

const encodeRequest = Schema.encodeSync(
  Schema.fromJsonString(EnhancedPlantCreateRequest)
)

/**
 * The claim of a create sent with an Idempotency-Key. The request is hashed
 * as the schema encodes it, so the order of the body's fields does not count.
 */
export const createClaimOf = (
  request: EnhancedPlantCreateRequest,
  key: IdempotencyKey | undefined
): Option.Option<CreateClaim> =>
  Option.map(Option.fromNullishOr(key), (key) => ({
    key,
    requestHash: createHash('sha256')
      .update(encodeRequest(request))
      .digest('hex'),
  }))

/**
 * Records that the keyed create's photo and award have run. A failure only
 * means a retry runs them again: the photo goes to a plant without one, and
 * the award unlocks once.
 */
export const settleClaim = (claim: Option.Option<CreateClaim>) =>
  Option.match(claim, {
    onNone: () => Effect.void,
    onSome: ({ key }) =>
      Effect.gen(function* () {
        const { id: userId } = yield* CurrentUser
        const keys = yield* PlantCreateKeyRepository
        yield* keys.settle(userId, key)
      }).pipe(
        Effect.catchTag('SqlError', (error) =>
          Effect.logWarning('Plant create key left unsettled', { error })
        )
      ),
  })
