import { failureOf } from '@lily/shared/testing'
import { Array, Effect, Option, Record, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { ZoneName } from '../domains/common/date/zone-name'
import {
  CANONICAL_TIME_ZONES,
  COUNTRY_TIME_ZONES,
  TIME_ZONE_ALIASES,
} from '../domains/notification/time-zones.generated'
import { parseTime, validateTimeFormat } from '../domains/notification/timezone'

describe('Timezone Utilities', () => {
  describe('validateTimeFormat', () => {
    it('should accept valid time - midnight', async () => {
      const result = await Effect.runPromise(validateTimeFormat('00:00'))

      expect(result).toBe('00:00')
    })

    it('should accept valid time - end of day', async () => {
      const result = await Effect.runPromise(validateTimeFormat('23:59'))

      expect(result).toBe('23:59')
    })

    it('should fail for invalid hour - 24', async () => {
      const result = await Effect.runPromiseExit(validateTimeFormat('24:00'))

      expect(failureOf(result)._tag).toBe('InvalidTimeFormatError')
    })

    it('should fail for invalid minute - 60', async () => {
      const result = await Effect.runPromiseExit(validateTimeFormat('12:60'))

      expect(failureOf(result)._tag).toBe('InvalidTimeFormatError')
    })

    it('should fail for single digit hour', async () => {
      const result = await Effect.runPromiseExit(validateTimeFormat('9:30'))

      expect(failureOf(result)._tag).toBe('InvalidTimeFormatError')
    })

    it('should fail for single digit minute', async () => {
      const result = await Effect.runPromiseExit(validateTimeFormat('09:5'))

      expect(failureOf(result)._tag).toBe('InvalidTimeFormatError')
    })

    it('should fail for invalid separator', async () => {
      const result = await Effect.runPromiseExit(validateTimeFormat('09.30'))

      expect(failureOf(result)._tag).toBe('InvalidTimeFormatError')
    })

    it('should fail for time with seconds', async () => {
      const result = await Effect.runPromiseExit(validateTimeFormat('09:30:00'))

      expect(failureOf(result)._tag).toBe('InvalidTimeFormatError')
    })
  })

  describe('parseTime', () => {
    it('should parse valid time to hours and minutes', async () => {
      const result = await Effect.runPromise(parseTime('09:30'))

      expect(result.hours).toBe(9)
      expect(result.minutes).toBe(30)
    })

    it('should parse midnight correctly', async () => {
      const result = await Effect.runPromise(parseTime('00:00'))

      expect(result.hours).toBe(0)
      expect(result.minutes).toBe(0)
    })

    it('should fail for invalid time format', async () => {
      const result = await Effect.runPromiseExit(parseTime('invalid'))

      expect(failureOf(result)._tag).toBe('InvalidTimeFormatError')
    })
  })

  describe('ZoneName Schema', () => {
    const decode = Schema.decodeUnknownOption(ZoneName)

    it.each([
      ['Eire', 'Europe/Dublin'],
      ['Europe/Kiev', 'Europe/Kyiv'],
      ['US/Pacific', 'America/Los_Angeles'],
      ['Etc/UTC', 'UTC'],
    ])('decodes the alias %s to %s', (alias, zone) => {
      expect(decode(alias)).toEqual(Option.some(zone))
    })

    it.each(['UTC'])('keeps the canonical zone %s', (zone) => {
      expect(decode(zone)).toEqual(Option.some(zone))
    })

    it('keeps every zone that zone.tab lists for a country', () => {
      expect(
        Array.filter(
          COUNTRY_TIME_ZONES,
          (zone) => !Option.exists(decode(zone), (decoded) => decoded === zone)
        )
      ).toEqual([])
    })

    it.each([
      ['europe/paris', 'Europe/Paris'],
      ['utc', 'UTC'],
      ['ASIA/CALCUTTA', 'Asia/Kolkata'],
      ['EST5EDT', 'America/New_York'],
      ['PST8PDT', 'America/Los_Angeles'],
      ['pst8pdt', 'America/Los_Angeles'],
    ])('decodes %s to %s', (name, zone) => {
      expect(decode(name)).toEqual(Option.some(zone))
    })

    it('folds no two zone names to the same spelling', () => {
      const names = [...CANONICAL_TIME_ZONES, ...Record.keys(TIME_ZONE_ALIASES)]
      expect(new Set(Array.map(names, (name) => name.toLowerCase())).size).toBe(
        names.length
      )
    })

    it.each(['Not/AZone', '+05:00', 'GMT+05:00', 'toString', 'tostring', ''])(
      'rejects %j',
      (zone) => {
        expect(decode(zone)).toEqual(Option.none())
      }
    )

    it('rejects an alias on encode', () => {
      expect(Option.isNone(Schema.encodeUnknownOption(ZoneName)('Eire'))).toBe(
        true
      )
    })
  })
})
