import { clientFor } from '@lily/mcp/api-access'
import { PickedDays, type VacationState } from '@lily/shared'
import { DateTime, Effect, Match, Option } from 'effect'

const NO_VACATION = 'You have no vacation set in Lily.'

const pickedDay = (stored: Date) => PickedDays.of(DateTime.makeUnsafe(stored))

export const describeVacation = (state: VacationState) =>
  Option.match(
    Option.all({
      start: Option.map(Option.fromNullishOr(state.startDate), pickedDay),
      end: Option.map(Option.fromNullishOr(state.endDate), pickedDay),
    }),
    {
      onNone: () => NO_VACATION,
      onSome: ({ start, end }) =>
        Match.value(state.status).pipe(
          Match.when(
            'active',
            () =>
              `You are on vacation. It started on ${start} and ends on ${end}. Lily sends you no care reminders until then.`
          ),
          Match.when(
            'scheduled',
            () =>
              `You have a vacation planned. It starts on ${start} and ends on ${end}. Lily sends you care reminders until it starts.`
          ),
          Match.when('none', () => NO_VACATION),
          Match.exhaustive
        ),
    }
  )

export const getVacationEffect = Effect.fn('MCP.getVacation')(function* () {
  const apiClient = yield* clientFor('get_vacation')
  return { text: describeVacation(yield* apiClient.getVacation) }
})
