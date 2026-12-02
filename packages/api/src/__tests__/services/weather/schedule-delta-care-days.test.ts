import {
  buildWeatherCtx,
  hotWeekForecast,
  makeSchedulePlant,
  mockHeatWaveHistory,
  mockWeatherDataModerate,
} from '@lily/api/__tests__/fixtures/weather'
import { calculateScheduleDelta } from '@lily/api/services/weather/algorithm/adjustment'
import { CareDay, CareDays, ZoneName } from '@lily/shared'
import { Array, DateTime } from 'effect'
import { describe, expect, it } from 'vitest'

const PARIS = ZoneName.make('Europe/Paris')

const moderateWeek = buildWeatherCtx(
  Array.makeBy(7, (i) => ({
    ...mockWeatherDataModerate,
    date: `2026-02-${10 + i}`,
  }))
)

const startOf = (day: string) =>
  DateTime.toDateUtc(CareDays.startOf(CareDay.make(day), PARIS))

const wateringDelta = (care: {
  readonly wateredAt: string
  readonly dueDay: string
  readonly now: string
  readonly frequency: number
  readonly isOutdoor: boolean
  readonly weather: ReturnType<typeof buildWeatherCtx>
}) =>
  calculateScheduleDelta(
    makeSchedulePlant({
      careTimezone: PARIS,
      wateringFrequencyDays: care.frequency,
      isOutdoor: care.isOutdoor,
      lastWateredAt: new Date(care.wateredAt),
      nextWateringAt: startOf(care.dueDay),
    }),
    care.weather,
    new Date(care.now).getTime()
  ).wateringDaysDelta

const dueThreeDaysAfter = (wateredAt: string, dueDay: string) =>
  wateringDelta({
    wateredAt,
    dueDay,
    now: wateredAt,
    frequency: 3,
    isOutdoor: false,
    weather: moderateWeek,
  })

describe('calculateScheduleDelta counts care days in the zone of the plant', () => {
  it.each([
    {
      change: 'summer time starts on 2026-03-29',
      acrossTheChange: dueThreeDaysAfter('2026-03-27T10:30:00Z', '2026-03-30'),
      aWeekEarlier: dueThreeDaysAfter('2026-03-20T10:30:00Z', '2026-03-23'),
    },
    {
      change: 'summer time ends on 2026-10-25',
      acrossTheChange: dueThreeDaysAfter('2026-10-23T10:30:00Z', '2026-10-26'),
      aWeekEarlier: dueThreeDaysAfter('2026-10-16T10:30:00Z', '2026-10-19'),
    },
  ])('moves nothing when $change, as a week earlier', (deltas) => {
    expect(deltas).toMatchObject({ acrossTheChange: 0, aWeekEarlier: 0 })
  })

  it('moves nothing after a watering in the afternoon under neutral weather', () => {
    expect(dueThreeDaysAfter('2026-08-10T13:00:00Z', '2026-08-13')).toBe(0)
  })

  it('pulls the due day back to today, not tomorrow, in the afternoon', () => {
    expect(
      wateringDelta({
        wateredAt: '2026-08-10T07:00:00Z',
        dueDay: '2026-08-17',
        now: '2026-08-15T12:00:00Z',
        frequency: 7,
        isOutdoor: true,
        weather: buildWeatherCtx(hotWeekForecast, mockHeatWaveHistory),
      })
    ).toBe(-2)
  })

  it('leaves an overdue due day where it is when the weather asks for water sooner', () => {
    expect(
      wateringDelta({
        wateredAt: '2026-08-05T07:00:00Z',
        dueDay: '2026-08-12',
        now: '2026-08-15T12:00:00Z',
        frequency: 7,
        isOutdoor: true,
        weather: buildWeatherCtx(hotWeekForecast, mockHeatWaveHistory),
      })
    ).toBe(0)
  })
})
