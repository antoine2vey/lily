import {
  CurrentGrant,
  Grant,
  InsufficientScopeError,
} from '@lily/api/services/auth/middleware.types'
import { Effect, Option } from 'effect'

/**
 * `PUT /plants/:id` opens to `plants:write`, whose consent text names editing
 * a plant and not uploading a photo, which `photos:write` covers. So a
 * connection may change the plant but not send its picture. The app may.
 */
export const imageWithinGrant = <Image>(
  image: Image | undefined
): Effect.Effect<void, InsufficientScopeError, CurrentGrant> =>
  Effect.flatMap(CurrentGrant, (grant) =>
    Option.isSome(Option.fromUndefinedOr(image)) &&
    Grant.$is('Connection')(grant)
      ? Effect.fail(
          new InsufficientScopeError({
            message: 'A connected client cannot change the picture of a plant',
            required: 'app-only',
          })
        )
      : Effect.void
  )
