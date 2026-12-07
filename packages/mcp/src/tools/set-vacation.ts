import { clientFor } from '@lily/mcp/api-access'
import { describeVacation } from '@lily/mcp/tools/get-vacation'
import type { CareDay } from '@lily/shared'
import { Effect, Match, Option } from 'effect'

const NOTHING_TO_CANCEL =
  'You have no vacation set in Lily, so there was nothing to cancel.'

/** The tool's schema allows both days, or `cancel: true` without days. */
export const setVacationEffect = Effect.fn('MCP.setVacation')(
  function* (params: {
    readonly startDate?: CareDay
    readonly endDate?: CareDay
    readonly cancel?: boolean
  }) {
    const apiClient = yield* clientFor('set_vacation')
    const days = Option.all({
      start: Option.fromNullishOr(params.startDate),
      end: Option.fromNullishOr(params.endDate),
    })

    return yield* Option.match(days, {
      onSome: (picked) =>
        Effect.map(apiClient.setVacation(picked), (state) => ({
          text: `Vacation saved. ${describeVacation(state)}`,
        })),
      onNone: () =>
        apiClient.cancelVacation.pipe(
          Effect.as({
            text: 'Your vacation is cancelled. Lily sends your care reminders again.',
          }),
          // Cancelling twice leaves the account the way the user asked for.
          Effect.catchTag('ExternalServiceError', (error) =>
            Match.value(error.statusCode).pipe(
              Match.when(404, () =>
                Effect.succeed({ text: NOTHING_TO_CANCEL })
              ),
              Match.orElse(() => Effect.fail(error))
            )
          )
        ),
    })
  }
)
