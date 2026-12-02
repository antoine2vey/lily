import type { DateTime } from 'effect'
import { CareDay, CareDays } from '../../care/care-day'
import { utcDayKey } from './timezone'
import type { ZoneName } from './zone-name'

/**
 * The calendar day a user picked for a vacation or a delegation. It is sent
 * and stored as the UTC midnight of that day, and it begins at the midnight of
 * the user it belongs to, so compare it as a day and never as an instant.
 */
const of = (stored: DateTime.DateTime): CareDay =>
  CareDay.make(utcDayKey(stored))

export const PickedDays = {
  of,
  /** Whether the picked day has begun in `zone`. */
  hasBegun: (
    stored: DateTime.DateTime,
    zone: ZoneName,
    now: DateTime.DateTime
  ): boolean => !CareDays.isBefore(CareDays.today(zone, now), of(stored)),
  /** First instant of the picked day in `zone`. */
  startOf: (stored: DateTime.DateTime, zone: ZoneName): DateTime.Utc =>
    CareDays.startOf(of(stored), zone),
} as const
