import {
  type CareDay,
  CareDays,
  parseApiDate,
  utcDayKey,
  type ZoneName,
} from '@lily/shared'
import { DateTime, Option } from 'effect'

/** The calendar day after the day of `now` in `timezone`, as a date id. */
export const tomorrowId = (
  timezone: ZoneName,
  now: DateTime.DateTime
): CareDay => CareDays.addDays(CareDays.today(timezone, now), 1)

/**
 * The instant the API stores for a picked vacation or delegation day: the UTC
 * midnight of that day, whatever the device zone.
 */
export const pickedDayInstant = (dateId: string): Date =>
  DateTime.toDateUtc(DateTime.makeUnsafe(`${dateId}T00:00:00.000Z`))

/**
 * The date id of a stored vacation or delegation day. It is read in UTC,
 * because the device zone gives the day before west of UTC.
 */
export const pickedDayOf = (
  stored: Date | null | undefined
): Option.Option<string> => Option.map(parseApiDate(stored), utcDayKey)
