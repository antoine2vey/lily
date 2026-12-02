import { DateTime, Match, Option, pipe, Schema } from 'effect'
import { PickedDays } from '../common/date/picked-day'
import { DEFAULT_ZONE, type ZoneName } from '../common/date/zone-name'

export const VacationStatus = Schema.Literals(['none', 'scheduled', 'active'])
export type VacationStatus = typeof VacationStatus.Type

export const VacationState = Schema.Struct({
  status: VacationStatus,
  startDate: Schema.NullOr(Schema.DateFromString),
  endDate: Schema.NullOr(Schema.DateFromString),
})
export type VacationState = typeof VacationState.Type

export const SetVacationRequest = Schema.Struct({
  startDate: Schema.DateFromString,
  endDate: Schema.DateFromString,
})
export type SetVacationRequest = typeof SetVacationRequest.Type

// Maximum vacation length accepted by the API.
export const VACATION_MAX_DURATION_DAYS = 365

// The subset of the user row the vacation predicate needs — satisfied by the
// full DB row and by UserNotificationSettings alike.
export interface VacationFields {
  readonly vacationStatus: VacationStatus
  readonly vacationStart: Date | null
  readonly vacationEnd: Date | null
}

/** The vacation columns with the zone their picked days begin in. */
export interface Vacationer extends VacationFields {
  readonly timezone: ZoneName | null
}

/**
 * Whether care/engagement notifications are muted for this user right now.
 *
 * The 'scheduled' clause covers the window between the user's midnight of the
 * start day and the vacation-scheduler's next poll (up to 5 minutes), so
 * nothing leaks while the status flip is pending.
 */
export const isOnVacation = (user: Vacationer, nowDate: Date): boolean =>
  Match.value(user.vacationStatus).pipe(
    Match.when('active', () => true),
    Match.when('scheduled', () =>
      pipe(
        Option.all({
          start: Option.fromNullishOr(user.vacationStart),
          end: Option.fromNullishOr(user.vacationEnd),
        }),
        Option.match({
          onNone: () => false,
          onSome: ({ start, end }) => {
            const zone = Option.getOrElse(
              Option.fromNullishOr(user.timezone),
              () => DEFAULT_ZONE
            )
            const now = DateTime.makeUnsafe(nowDate)
            return (
              PickedDays.hasBegun(DateTime.makeUnsafe(start), zone, now) &&
              !PickedDays.hasBegun(DateTime.makeUnsafe(end), zone, now)
            )
          },
        })
      )
    ),
    Match.when('none', () => false),
    Match.exhaustive
  )
