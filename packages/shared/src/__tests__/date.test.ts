import { DateTime } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CareDay } from '../domains/care/care-day'
import {
  daysBetween,
  daysSince,
  formatApiRelativeTime,
  formatDateWithWeekday,
  formatDaysUntilHuman,
  formatIsoDate,
  formatLongDate,
  formatPlainDateShort,
  formatPlainDateWeekday,
  formatPlainDateWeekdayShort,
  formatRelativeTime,
  formatShortDate,
  getDateGroupLabel,
  getRelativeTime,
  isFuture,
  isOverdue,
  isToday,
  localDayKey,
  localDayOffset,
  plainDateDayOfMonth,
  startOfDay,
  startOfWeek,
} from '../domains/common/date'
import { ZoneName } from '../domains/common/date/zone-name'

const createFixedDateTime = (
  year: number,
  month: number,
  day: number,
  hour = 12,
  minute = 0,
  second = 0
): DateTime.DateTime =>
  DateTime.makeUnsafe({
    year,
    month,
    day,
    hour,
    minute,
    second,
    millisecond: 0,
  })

const atDeviceWallTime = (
  year: number,
  month: number,
  day: number,
  hour: number
): DateTime.DateTime =>
  DateTime.makeUnsafe(new Date(year, month - 1, day, hour).getTime())

const FIRST_AND_LAST_HOUR = [0, 23]

describe('Date Utilities', () => {
  describe('daysBetween', () => {
    it('should return positive difference between two dates', () => {
      const date1 = createFixedDateTime(2024, 6, 10)
      const date2 = createFixedDateTime(2024, 6, 20)
      const result = daysBetween(date1, date2)
      expect(result).toBe(10)
    })

    it('should return absolute difference regardless of order', () => {
      const date1 = createFixedDateTime(2024, 6, 20)
      const date2 = createFixedDateTime(2024, 6, 10)
      const result = daysBetween(date1, date2)
      expect(result).toBe(10)
    })
  })

  describe('formatRelativeTime', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2024-06-15T12:00:00Z'))
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('should return "Yesterday" for 1 day ago', () => {
      const yesterday = createFixedDateTime(2024, 6, 14, 12, 0)
      const result = formatRelativeTime(yesterday)
      expect(result).toBe('Yesterday')
    })

    it('should return days ago for less than 7 days', () => {
      const fiveDaysAgo = createFixedDateTime(2024, 6, 10, 12, 0)
      const result = formatRelativeTime(fiveDaysAgo)
      expect(result).toBe('5 days ago')
    })
  })

  describe('getRelativeTime', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2024-06-15T12:00:00Z'))
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('should return "now" tag for less than 1 minute ago', () => {
      const justNow = createFixedDateTime(2024, 6, 15, 11, 59, 30)
      const result = getRelativeTime(justNow)
      expect(result).toEqual({ _tag: 'now' })
    })

    it('should return "minutes" tag with value for less than 60 minutes', () => {
      const thirtyMinutesAgo = createFixedDateTime(2024, 6, 15, 11, 30)
      const result = getRelativeTime(thirtyMinutesAgo)
      expect(result).toEqual({ _tag: 'minutes', value: 30 })
    })

    it('should return "hours" tag with value for less than 24 hours', () => {
      const threeHoursAgo = createFixedDateTime(2024, 6, 15, 9, 0)
      const result = getRelativeTime(threeHoursAgo)
      expect(result).toEqual({ _tag: 'hours', value: 3 })
    })

    it('should return "days" tag with value for less than 7 days', () => {
      const fiveDaysAgo = createFixedDateTime(2024, 6, 10, 12, 0)
      const result = getRelativeTime(fiveDaysAgo)
      expect(result).toEqual({ _tag: 'days', value: 5 })
    })

    it('should return "date" tag with formatted string for older dates', () => {
      const twoWeeksAgo = createFixedDateTime(2024, 6, 1, 12, 0)
      const result = getRelativeTime(twoWeeksAgo)
      expect(result._tag).toBe('date')
      if (result._tag === 'date') {
        expect(result.formatted.length).toBeGreaterThan(0)
      }
    })
  })

  describe('formatShortDate', () => {
    it.each(FIRST_AND_LAST_HOUR)(
      'prints the day the device is in at %i:00',
      (hour) => {
        expect(
          formatShortDate(atDeviceWallTime(2024, 6, 17, hour), 'en-US')
        ).toBe('Mon, Jun 17')
      }
    )
  })

  describe('formatLongDate', () => {
    it.each(FIRST_AND_LAST_HOUR)(
      'prints the day the device is in at %i:00',
      (hour) => {
        expect(
          formatLongDate(atDeviceWallTime(2024, 6, 15, hour), 'en-US')
        ).toBe('June 15, 2024')
      }
    )
  })

  describe('formatDateWithWeekday', () => {
    it.each(FIRST_AND_LAST_HOUR)(
      'prints the day the device is in at %i:00',
      (hour) => {
        expect(
          formatDateWithWeekday(atDeviceWallTime(2024, 6, 17, hour), 'en-US')
        ).toBe('Monday, Jun 17')
      }
    )
  })

  describe('isToday', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2024-06-15T12:00:00Z'))
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('should return true for today at different times', () => {
      const todayMorning = createFixedDateTime(2024, 6, 15, 6, 0)
      const todayEvening = createFixedDateTime(2024, 6, 15, 22, 0)
      expect(
        isToday(todayMorning, DateTime.nowUnsafe(), ZoneName.make('UTC'))
      ).toBe(true)
      expect(
        isToday(todayEvening, DateTime.nowUnsafe(), ZoneName.make('UTC'))
      ).toBe(true)
    })

    it('should return false for yesterday', () => {
      const yesterday = createFixedDateTime(2024, 6, 14, 12, 0)
      expect(
        isToday(yesterday, DateTime.nowUnsafe(), ZoneName.make('UTC'))
      ).toBe(false)
    })
  })

  describe('isOverdue', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2024-06-15T12:00:00Z'))
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('should return true for earlier today', () => {
      const earlierToday = createFixedDateTime(2024, 6, 15, 10, 0)
      expect(isOverdue(earlierToday)).toBe(true)
    })

    it('should return false for later today', () => {
      const laterToday = createFixedDateTime(2024, 6, 15, 14, 0)
      expect(isOverdue(laterToday)).toBe(false)
    })
  })

  describe('isFuture', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2024-06-15T12:00:00Z'))
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('should return true for later today', () => {
      const laterToday = createFixedDateTime(2024, 6, 15, 14, 0)
      expect(isFuture(laterToday)).toBe(true)
    })

    it('should return false for earlier today', () => {
      const earlierToday = createFixedDateTime(2024, 6, 15, 10, 0)
      expect(isFuture(earlierToday)).toBe(false)
    })
  })

  describe('startOfDay', () => {
    it('should return 00:00:00.000 of the same day', () => {
      const dateTime = createFixedDateTime(2024, 6, 15, 14, 30, 45)
      const result = startOfDay(dateTime, ZoneName.make('UTC'))
      const parts = DateTime.toParts(result)

      expect(parts.year).toBe(2024)
      expect(parts.month).toBe(6)
      expect(parts.day).toBe(15)
      expect(parts.hour).toBe(0)
      expect(parts.minute).toBe(0)
      expect(parts.second).toBe(0)
      expect(parts.millisecond).toBe(0)
    })

    it('should handle already at midnight', () => {
      const midnight = createFixedDateTime(2024, 6, 15, 0, 0, 0)
      const result = startOfDay(midnight, ZoneName.make('UTC'))
      const parts = DateTime.toParts(result)

      expect(parts.hour).toBe(0)
      expect(parts.minute).toBe(0)
      expect(parts.second).toBe(0)
    })
  })

  describe('startOfWeek', () => {
    const instantOf = (dateTime: DateTime.DateTime) =>
      DateTime.formatIso(DateTime.toUtc(dateTime))

    it('returns Monday 00:00 for a Sunday, the last day of the week', () => {
      const sunday = DateTime.makeUnsafe('2026-11-15T16:15:00.000Z')

      expect(instantOf(startOfWeek(sunday, ZoneName.make('UTC')))).toBe(
        '2026-11-09T00:00:00.000Z'
      )
    })

    it('returns the same instant for a Monday at midnight', () => {
      const monday = DateTime.makeUnsafe('2026-11-09T00:00:00.000Z')

      expect(instantOf(startOfWeek(monday, ZoneName.make('UTC')))).toBe(
        '2026-11-09T00:00:00.000Z'
      )
    })

    it('uses the local week when the zone is already on Monday', () => {
      const sundayInUtc = DateTime.makeUnsafe('2026-11-15T16:15:00.000Z')

      expect(
        instantOf(startOfWeek(sundayInUtc, ZoneName.make('Pacific/Auckland')))
      ).toBe('2026-11-15T11:00:00.000Z')
    })

    it('crosses a month boundary', () => {
      const wednesday = DateTime.makeUnsafe('2026-07-01T12:00:00.000Z')

      expect(
        instantOf(startOfWeek(wednesday, ZoneName.make('Europe/Paris')))
      ).toBe('2026-06-28T22:00:00.000Z')
    })
  })

  describe('getDateGroupLabel', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2024-06-15T12:00:00Z'))
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('should return "Today" for today', () => {
      const today = createFixedDateTime(2024, 6, 15, 8, 0)
      expect(getDateGroupLabel(today, ZoneName.make('UTC'))).toBe('Today')
    })

    it('should return formatted date for other days', () => {
      const lastWeek = createFixedDateTime(2024, 6, 10, 12, 0)
      const result = getDateGroupLabel(lastWeek, ZoneName.make('UTC'))
      expect(result).not.toBe('Today')
      expect(result).not.toBe('Yesterday')
      expect(result.length).toBeGreaterThan(0)
    })
  })

  describe('Convenience functions', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2024-06-15T12:00:00Z'))
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    describe('formatApiRelativeTime', () => {
      it('should return default for null', () => {
        const result = formatApiRelativeTime(null)
        expect(result).toBe('Unknown')
      })
    })
  })

  describe('timezone-aware functions', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      // Jan 29, 2025 12:00 UTC (Wednesday)
      vi.setSystemTime(new Date('2025-01-29T12:00:00Z'))
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('isToday with timezone — day boundary: Jan 28 23:30 UTC is Jan 29 in Paris', () => {
      // Jan 28 23:30 UTC = Jan 29 00:30 in Europe/Paris (UTC+1)
      const utcDt = createFixedDateTime(2025, 1, 28, 23, 30)
      // Reference is Jan 28 12:00 UTC = Jan 28 13:00 Paris
      const ref = createFixedDateTime(2025, 1, 28, 12, 0)
      // In Paris: target is Jan 29, ref is Jan 28 → not today
      expect(isToday(utcDt, ref, ZoneName.make('Europe/Paris'))).toBe(false)
    })

    it('startOfDay with timezone returns midnight in user timezone', () => {
      const utcDt = createFixedDateTime(2025, 1, 29, 10, 30)
      const result = startOfDay(utcDt, ZoneName.make('America/New_York'))
      const parts = DateTime.toParts(result)
      expect(parts.hour).toBe(0)
      expect(parts.minute).toBe(0)
      expect(parts.second).toBe(0)
      // In NY, 10:30 UTC = 05:30 Jan 29 → startOfDay = Jan 29 00:00
      expect(parts.day).toBe(29)
    })
  })

  describe('formatIsoDate', () => {
    it('should return default value for null', () => {
      const result = formatIsoDate(null)
      expect(result).toBe('Never')
    })

    it('should handle end of year', () => {
      const result = formatIsoDate('2024-12-31T23:59:59Z')
      expect(result).toBe('2024-12-31')
    })
  })

  describe('formatDaysUntilHuman', () => {
    const today = CareDay.make('2024-06-15')

    it.each([
      ['2024-06-15', 'Today'],
      ['2024-06-16', 'Tomorrow'],
      ['2024-06-20', 'In 5 days'],
      ['2024-06-12', '3 days overdue'],
    ])('reads %s on 2024-06-15 as "%s"', (dueDay, expected) => {
      expect(formatDaysUntilHuman(CareDay.make(dueDay), today)).toBe(expected)
    })

    it('returns the default value for a missing day', () => {
      expect(formatDaysUntilHuman(null, today)).toBe('Not scheduled')
      expect(formatDaysUntilHuman(undefined, today)).toBe('Not scheduled')
      expect(formatDaysUntilHuman(null, today, 'Not set')).toBe('Not set')
    })
  })

  describe('daysSince', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      // June 15, 2024 12:00 UTC (Saturday)
      vi.setSystemTime(new Date('2024-06-15T12:00:00Z'))
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('should return 0 for today', () => {
      const today = new Date('2024-06-15T08:00:00Z')
      const result = daysSince(today)
      expect(result).toBe(0)
    })

    it('should return correct days for older dates', () => {
      const tenDaysAgo = new Date('2024-06-05T12:00:00Z')
      const result = daysSince(tenDaysAgo)
      expect(result).toBe(10)
    })

    it('should return default value for null', () => {
      const result = daysSince(null)
      expect(result).toBe(0)
    })

    it('should handle future dates (returns positive value)', () => {
      const futureDate = new Date('2024-06-20T12:00:00Z')
      const result = daysSince(futureDate)
      // daysBetween returns absolute value
      expect(result).toBe(5)
    })
  })

  describe('localDayKey', () => {
    it('rolls into the next day for a timezone ahead of UTC', () => {
      // 23:30Z is 00:30 the next day in Paris (UTC+1) and 08:30 in Tokyo (UTC+9)
      const dt = DateTime.makeUnsafe('2025-01-29T23:30:00Z')
      expect(localDayKey(dt, ZoneName.make('Europe/Paris'))).toBe('2025-01-30')
      expect(localDayKey(dt, ZoneName.make('Asia/Tokyo'))).toBe('2025-01-30')
    })

    it('rolls into the previous day for a timezone behind UTC', () => {
      // 02:00Z is 21:00 the previous day in New York (UTC-5)
      const dt = DateTime.makeUnsafe('2025-01-29T02:00:00Z')
      expect(localDayKey(dt, ZoneName.make('America/New_York'))).toBe(
        '2025-01-28'
      )
    })

    it('zero-pads single-digit month and day', () => {
      const dt = DateTime.makeUnsafe('2025-03-05T12:00:00Z')
      expect(localDayKey(dt, ZoneName.make('UTC'))).toBe('2025-03-05')
    })
  })

  describe('localDayOffset', () => {
    const ref = DateTime.makeUnsafe('2025-01-29T14:00:00Z')

    it('is positive for future days and negative for past days', () => {
      expect(
        localDayOffset(
          DateTime.makeUnsafe('2025-01-30T08:00:00Z'),
          ref,
          ZoneName.make('UTC')
        )
      ).toBe(1)
      expect(
        localDayOffset(
          DateTime.makeUnsafe('2025-01-28T08:00:00Z'),
          ref,
          ZoneName.make('UTC')
        )
      ).toBe(-1)
    })

    it('depends on the timezone, not UTC (cross-midnight skew)', () => {
      // Reference 23:30Z is already Jan 30 in Paris; target is Jan 30 21:00Z.
      const skewRef = DateTime.makeUnsafe('2025-01-29T23:30:00Z')
      const target = DateTime.makeUnsafe('2025-01-30T20:00:00Z')
      // UTC: Jan 29 -> Jan 30 = +1 day
      expect(localDayOffset(target, skewRef, ZoneName.make('UTC'))).toBe(1)
      // Paris: both are Jan 30 = same day
      expect(
        localDayOffset(target, skewRef, ZoneName.make('Europe/Paris'))
      ).toBe(0)
    })

    it('stays correct across a DST spring-forward transition', () => {
      // Europe/Paris springs forward 2025-03-30 (a 23-hour local day).
      const before = DateTime.makeUnsafe('2025-03-29T10:00:00Z')
      const after = DateTime.makeUnsafe('2025-04-02T10:00:00Z')
      expect(localDayOffset(after, before, ZoneName.make('Europe/Paris'))).toBe(
        4
      )
    })
  })

  describe('plain-date formatters', () => {
    it('formats a YYYY-MM-DD key as a localized weekday', () => {
      // 2025-01-29 is a Wednesday
      expect(formatPlainDateWeekdayShort('2025-01-29', 'en-US')).toBe('Wed')
      expect(formatPlainDateWeekday('2025-01-29', 'en-US')).toBe('Wednesday')
      expect(formatPlainDateWeekday('2025-01-29', 'fr')).toBe('mercredi')
    })

    it('formats a YYYY-MM-DD key as a short date', () => {
      expect(formatPlainDateShort('2025-01-29', 'en-US')).toBe('Wed, Jan 29')
      expect(formatPlainDateShort('2025-01-29', 'fr')).toBe('mer. 29 janv.')
      expect(formatPlainDateShort('not-a-date', 'en-US')).toBe('not-a-date')
    })

    it('extracts the day-of-month', () => {
      expect(plainDateDayOfMonth('2025-01-29')).toBe(29)
      expect(plainDateDayOfMonth('2025-02-05')).toBe(5)
    })

    it('falls back gracefully on an unparseable key', () => {
      expect(formatPlainDateWeekdayShort('not-a-date', 'en-US')).toBe(
        'not-a-date'
      )
      expect(plainDateDayOfMonth('not-a-date')).toBe(0)
    })
  })
})
