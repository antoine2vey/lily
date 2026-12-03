import {
  buildWeatherCtx,
  hotWeekForecast,
  makeSchedulePlant,
  mockHeatWaveHistory,
  mockWeatherDataModerate,
  tropicalMonsoonForecast,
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

const parisDayOf = (instant: string) =>
  CareDays.of(DateTime.makeUnsafe(instant), PARIS)

const wateringDelta = (care: {
  readonly wateredAt: string
  readonly dueDay: string
  readonly now: string
  readonly frequency: number
  readonly isOutdoor: boolean
  readonly weather: ReturnType<typeof buildWeatherCtx>
  readonly latitude?: number
}) =>
  calculateScheduleDelta(
    makeSchedulePlant({
      wateringFrequencyDays: care.frequency,
      isOutdoor: care.isOutdoor,
      lastWateredDay: parisDayOf(care.wateredAt),
      wateringDueDay: CareDay.make(care.dueDay),
    }),
    care.weather,
    parisDayOf(care.now),
    care.latitude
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

describe('calculateScheduleDelta counts in care days', () => {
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

  it.each([
    { plant: 'an outdoor plant', isOutdoor: true },
    { plant: 'an indoor plant', isOutdoor: false },
    {
      plant: 'an indoor plant at a known latitude',
      isOutdoor: false,
      latitude: 48.86,
    },
  ])(
    'leaves $plant due 2026-08-17 overdue on the mornings of 08-18 and 08-20 under neutral weather',
    ({ isOutdoor, latitude }) => {
      const deltaOn = (now: string) =>
        wateringDelta({
          wateredAt: '2026-08-10T07:00:00Z',
          dueDay: '2026-08-17',
          now,
          frequency: 7,
          isOutdoor,
          weather: moderateWeek,
          ...(latitude === undefined ? {} : { latitude }),
        })

      expect({
        august18At6: deltaOn('2026-08-18T04:00:00Z'),
        august20At6: deltaOn('2026-08-20T04:00:00Z'),
      }).toEqual({ august18At6: 0, august20At6: 0 })
    }
  )

  it('leaves an overdue due day where it is when the weather asks for water later', () => {
    expect(
      wateringDelta({
        wateredAt: '2026-08-10T07:00:00Z',
        dueDay: '2026-08-17',
        now: '2026-08-18T04:00:00Z',
        frequency: 7,
        isOutdoor: true,
        weather: buildWeatherCtx(tropicalMonsoonForecast),
      })
    ).toBe(0)
  })

  it('still delays a plant due today when the weather asks for water later', () => {
    expect(
      wateringDelta({
        wateredAt: '2026-08-10T07:00:00Z',
        dueDay: '2026-08-17',
        now: '2026-08-17T04:00:00Z',
        frequency: 7,
        isOutdoor: true,
        weather: buildWeatherCtx(tropicalMonsoonForecast),
      })
    ).toBeGreaterThan(0)
  })
})
