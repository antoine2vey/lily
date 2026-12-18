import { DateTime, Option, pipe } from 'effect'
import { describe, expect, it } from 'vitest'
import { startOfLocalDay } from '../domains/common/date'
import { ZoneName } from '../domains/common/date/zone-name'

const isoOf = (
  dayKey: string,
  timezone: string,
  daysLater?: number
): Option.Option<string> =>
  pipe(
    startOfLocalDay(dayKey, ZoneName.make(timezone), daysLater),
    Option.map((dt) => DateTime.formatIso(dt))
  )

describe('startOfLocalDay', () => {
  it('returns local midnight as an instant', () => {
    expect(isoOf('2026-01-15', 'UTC')).toEqual(
      Option.some('2026-01-15T00:00:00.000Z')
    )
    expect(isoOf('2026-01-15', 'Europe/Paris')).toEqual(
      Option.some('2026-01-14T23:00:00.000Z')
    )
    expect(isoOf('2026-01-15', 'America/New_York')).toEqual(
      Option.some('2026-01-15T05:00:00.000Z')
    )
  })

  it('lands on the next local midnight across a 23h spring-forward day', () => {
    expect(isoOf('2026-03-29', 'Europe/Paris')).toEqual(
      Option.some('2026-03-28T23:00:00.000Z')
    )
    expect(isoOf('2026-03-29', 'Europe/Paris', 1)).toEqual(
      Option.some('2026-03-29T22:00:00.000Z')
    )
  })

  it('lands on the next local midnight across a 25h fall-back day', () => {
    expect(isoOf('2026-11-01', 'America/New_York')).toEqual(
      Option.some('2026-11-01T04:00:00.000Z')
    )
    expect(isoOf('2026-11-01', 'America/New_York', 1)).toEqual(
      Option.some('2026-11-02T05:00:00.000Z')
    )
  })

  it('rolls daysLater over month and year ends', () => {
    expect(isoOf('2026-12-31', 'UTC', 1)).toEqual(
      Option.some('2027-01-01T00:00:00.000Z')
    )
    expect(isoOf('2026-02-28', 'UTC', 1)).toEqual(
      Option.some('2026-03-01T00:00:00.000Z')
    )
  })

  it('rejects keys that are not real calendar dates', () => {
    expect(startOfLocalDay('2026-02-30', ZoneName.make('UTC'))).toEqual(
      Option.none()
    )
    expect(startOfLocalDay('2026-1-5', ZoneName.make('UTC'))).toEqual(
      Option.none()
    )
    expect(startOfLocalDay('not-a-day', ZoneName.make('UTC'))).toEqual(
      Option.none()
    )
  })
})
