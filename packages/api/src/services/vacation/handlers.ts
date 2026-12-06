import type { Api } from '@lily/api/api'
import { vacationStartsFrom } from '@lily/api/services/auth/connection-limits'
import { withInfraErrorsAsDefect } from '@lily/api/services/helpers/error-handling'
import { cancelVacation } from '@lily/api/services/vacation/endpoints/cancel-vacation'
import { getVacation } from '@lily/api/services/vacation/endpoints/get-vacation'
import { setVacation } from '@lily/api/services/vacation/endpoints/set-vacation'
import { Effect } from 'effect'
import { HttpApiBuilder } from 'effect/http-api'

export const VacationApiLive = (api: Api) =>
  HttpApiBuilder.group(api, 'vacation', (handlers) =>
    handlers
      .handle('getVacation', () => getVacation.pipe(withInfraErrorsAsDefect))
      .handle('setVacation', ({ payload }) =>
        vacationStartsFrom.pipe(
          Effect.flatMap((startsFrom) => setVacation(payload, startsFrom)),
          withInfraErrorsAsDefect
        )
      )
      .handle('cancelVacation', () =>
        cancelVacation().pipe(withInfraErrorsAsDefect)
      )
  )
