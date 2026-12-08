import { createHash } from 'node:crypto'
import type { CreateClaim } from '@lily/api/services/plants/endpoints/create-plant'
import {
  EnhancedPlantCreateRequest,
  type IdempotencyKey,
} from '@lily/shared/plant'
import { Option, Schema } from 'effect'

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
