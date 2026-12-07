import { EventBus, publishWithRetry } from '@lily/api/events'
import {
  CareLogRepository,
  type FindCareLogsParams,
} from '@lily/api/repositories/care-log.repository'
import {
  CurrentGrant,
  CurrentUser,
  Grant,
} from '@lily/api/services/auth/middleware.types'
import type { CareLogsListResponse } from '@lily/shared/care-log'
import { Effect, Option, pipe } from 'effect'
import type { SqlError } from 'effect/sql/SqlError'

export const getCareLogs = (
  params: FindCareLogsParams
): Effect.Effect<
  CareLogsListResponse,
  SqlError,
  CareLogRepository | EventBus | CurrentUser | CurrentGrant
> =>
  Effect.gen(function* () {
    const repo = yield* CareLogRepository
    const eventBus = yield* EventBus
    const { id: userId } = yield* CurrentUser
    const grant = yield* CurrentGrant

    const result = yield* repo.findByPlantId(params)

    // HISTORY_HERO rewards a person opening a plant's history in the app, so
    // a connected AI client reads the same page without counting a view.
    const currentPage = pipe(
      Option.fromNullishOr(params.page),
      Option.getOrElse(() => 1)
    )
    if (currentPage === 1 && Grant.$is('App')(grant)) {
      yield* publishWithRetry(
        eventBus.publish({
          _tag: 'CareHistoryViewed',
          userId,
        })
      )
    }

    return result
  }).pipe(
    Effect.withSpan('CareLogsService.getCareLogs', {
      attributes: { 'plant.id': params.plantId },
    })
  )
