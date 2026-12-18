import {
  buildWeatherCtx,
  daysFromToday,
  desertSummerForecast,
  indoorFoliage7d,
  makeSchedulePlant,
  mockHeatWaveHistory,
  mockWeatherDataModerate,
  nordicWinterForecast,
  outdoorFoliage7d,
  parisWinterForecast,
  SCHEDULE_TODAY,
  tropicalMonsoonForecast,
} from '@lily/api/__tests__/fixtures/weather'
import { calculateScheduleDelta } from '@lily/api/services/weather/algorithm/adjustment'
import { CareDays } from '@lily/shared'
import { describe, expect, it } from 'vitest'

const today = SCHEDULE_TODAY

describe('calculateScheduleDelta', () => {
  // ─── The User's Bug — Paris Winter Indoor ─────────────────────────────

  describe('Paris winter indoor (the original bug)', () => {
    const ctx = buildWeatherCtx(parisWinterForecast)

    it('Indoor Foliage 7d + Paris winter → delta ~0 to +1 (NOT +7)', () => {
      const delta = calculateScheduleDelta(indoorFoliage7d, ctx, today)
      expect(delta.wateringDaysDelta).toBeGreaterThanOrEqual(0)
      expect(delta.wateringDaysDelta).toBeLessThanOrEqual(2)
    })
  })

  describe('outdoor cold scenarios', () => {
    it('Outdoor Foliage 7d + Nordic winter → even larger delta, capped at +4', () => {
      const ctx = buildWeatherCtx(nordicWinterForecast)
      const delta = calculateScheduleDelta(outdoorFoliage7d, ctx, today)
      expect(delta.wateringDaysDelta).toBeGreaterThan(0)
      expect(delta.wateringDaysDelta).toBeLessThanOrEqual(4) // ceil(7/2) = 4
    })
  })

  describe('heat and drought scenarios', () => {
    it('Indoor Foliage 7d + Desert summer → small negative delta', () => {
      const ctx = buildWeatherCtx(desertSummerForecast)
      const delta = calculateScheduleDelta(indoorFoliage7d, ctx, today)
      // Indoor dampening means only slight acceleration
      expect(delta.wateringDaysDelta).toBeLessThanOrEqual(0)
    })

    it('Outdoor Foliage 7d + Desert summer → larger negative delta', () => {
      const ctx = buildWeatherCtx(desertSummerForecast)
      const delta = calculateScheduleDelta(outdoorFoliage7d, ctx, today)
      // Hot + dry + wind compound for outdoor
      expect(delta.wateringDaysDelta).toBeLessThan(0)
    })
  })

  describe('rain scenarios', () => {
    it('Indoor Foliage 7d + Tropical monsoon → delta ~0 (rain irrelevant indoors)', () => {
      const ctx = buildWeatherCtx(tropicalMonsoonForecast)
      const delta = calculateScheduleDelta(indoorFoliage7d, ctx, today)
      // Indoor: no rain effect, temperature ~29°C is below TEMP_HIGH_C, humidity neutral
      expect(Math.abs(delta.wateringDaysDelta)).toBeLessThanOrEqual(1)
    })
  })

  describe('temporal scenarios', () => {
    it('Due today + moderate weather → delta = 0', () => {
      const dueToday = makeSchedulePlant({
        wateringFrequencyDays: 7,
        isOutdoor: false,
        lastWateredDay: daysFromToday(-7),
        wateringDueDay: today,
      })
      const ctx = buildWeatherCtx([
        mockWeatherDataModerate,
        { ...mockWeatherDataModerate, date: '2026-02-11' },
        { ...mockWeatherDataModerate, date: '2026-02-12' },
        { ...mockWeatherDataModerate, date: '2026-02-13' },
        { ...mockWeatherDataModerate, date: '2026-02-14' },
        { ...mockWeatherDataModerate, date: '2026-02-15' },
        { ...mockWeatherDataModerate, date: '2026-02-16' },
      ])
      const delta = calculateScheduleDelta(dueToday, ctx, today)
      // Moderate weather → adjustedDays ≈ 7 → ideal due day = stored one → 0
      expect(delta.wateringDaysDelta).toBe(0)
    })

    it('Due today + monsoon (outdoor) → positive delta (delay due to rain)', () => {
      const dueToday = makeSchedulePlant({
        wateringFrequencyDays: 7,
        isOutdoor: true,
        lastWateredDay: daysFromToday(-7),
        wateringDueDay: today,
      })
      const ctx = buildWeatherCtx(tropicalMonsoonForecast)
      const delta = calculateScheduleDelta(dueToday, ctx, today)
      // Rain dampens → adjustedDays > 7 → positive delta
      expect(delta.wateringDaysDelta).toBeGreaterThan(0)
    })
  })

  describe('stability (no jitter)', () => {
    it('Run 5x with identical Paris winter (indoor) → delta = 0 after first run', () => {
      const ctx = buildWeatherCtx(parisWinterForecast)
      // Use indoor plant where dampened factors produce small deltas that fit within cap
      const plant = { ...indoorFoliage7d }

      const firstDelta = calculateScheduleDelta(plant, ctx, today)

      const updatedPlant = {
        ...plant,
        wateringDueDay: CareDays.addDays(
          plant.wateringDueDay,
          firstDelta.wateringDaysDelta
        ),
      }

      // Subsequent runs should produce delta = 0
      for (let i = 0; i < 4; i++) {
        const delta = calculateScheduleDelta(updatedPlant, ctx, today)
        expect(delta.wateringDaysDelta).toBe(0)
      }
    })

    it('Outdoor plant converges within 3 runs with extreme weather', () => {
      const ctx = buildWeatherCtx(parisWinterForecast)
      let plant = { ...outdoorFoliage7d }

      // Run scheduler multiple times until convergence
      for (let i = 0; i < 3; i++) {
        const delta = calculateScheduleDelta(plant, ctx, today)
        if (delta.wateringDaysDelta === 0) break
        plant = {
          ...plant,
          wateringDueDay: CareDays.addDays(
            plant.wateringDueDay,
            delta.wateringDaysDelta
          ),
        }
      }

      // After convergence, next run should be 0
      const finalDelta = calculateScheduleDelta(plant, ctx, today)
      expect(finalDelta.wateringDaysDelta).toBe(0)
    })

    it('Run after manual watering → no conflict, delta = 0 for moderate weather', () => {
      const justManuallyWatered = makeSchedulePlant({
        wateringFrequencyDays: 7,
        isOutdoor: false,
        lastWateredDay: today,
        wateringDueDay: daysFromToday(7),
      })
      const ctx = buildWeatherCtx([
        mockWeatherDataModerate,
        { ...mockWeatherDataModerate, date: '2026-02-11' },
        { ...mockWeatherDataModerate, date: '2026-02-12' },
        { ...mockWeatherDataModerate, date: '2026-02-13' },
        { ...mockWeatherDataModerate, date: '2026-02-14' },
        { ...mockWeatherDataModerate, date: '2026-02-15' },
        { ...mockWeatherDataModerate, date: '2026-02-16' },
      ])
      const delta = calculateScheduleDelta(justManuallyWatered, ctx, today)
      expect(delta.wateringDaysDelta).toBe(0)
    })
  })

  describe('edge cases', () => {
    it('Empty forecast → delta = 0', () => {
      const ctx = buildWeatherCtx([])
      const delta = calculateScheduleDelta(indoorFoliage7d, ctx, today)
      expect(delta.wateringDaysDelta).toBe(0)
      expect(delta.fertilizationDaysDelta).toBe(0)
    })

    it('Single-day forecast → uses that day as the full average', () => {
      const ctx = buildWeatherCtx(desertSummerForecast.slice(0, 1))
      const plant = makeSchedulePlant({
        wateringFrequencyDays: 7,
        isOutdoor: true,
        lastWateredDay: daysFromToday(-3),
        wateringDueDay: daysFromToday(4),
      })
      const delta = calculateScheduleDelta(plant, ctx, today)
      // Single hot+dry day → should still produce a negative delta
      expect(delta.wateringDaysDelta).toBeLessThan(0)
    })

    it('All-null weather values → delta = 0 (graceful defaults)', () => {
      const nullDay = {
        date: '2026-02-10',
        temperatureMin: null,
        temperatureMax: null,
        temperatureMean: null,
        humidity: null,
        windSpeed: null,
        precipitation: null,
        solarRadiation: null,
        et0: null,
        cloudCover: null,
        soilTemperature: null,
      }
      const ctx = buildWeatherCtx([
        nullDay,
        { ...nullDay, date: '2026-02-11' },
        { ...nullDay, date: '2026-02-12' },
        { ...nullDay, date: '2026-02-13' },
        { ...nullDay, date: '2026-02-14' },
        { ...nullDay, date: '2026-02-15' },
        { ...nullDay, date: '2026-02-16' },
      ])
      const plant = makeSchedulePlant({
        wateringFrequencyDays: 7,
        isOutdoor: true,
        lastWateredDay: daysFromToday(-3),
        wateringDueDay: daysFromToday(4),
      })
      const delta = calculateScheduleDelta(plant, ctx, today)
      // All defaults → multiplier = 1.0 → adjustedDays = 7 → delta = 0
      expect(delta.wateringDaysDelta).toBe(0)
    })

    it('freq=1 daily plant + extreme heat → adjustedDays stays 1, delta capped', () => {
      const plant = makeSchedulePlant({
        wateringFrequencyDays: 1,
        isOutdoor: true,
        lastWateredDay: today,
        wateringDueDay: daysFromToday(1),
      })
      const ctx = buildWeatherCtx(desertSummerForecast, mockHeatWaveHistory)
      const delta = calculateScheduleDelta(plant, ctx, today)
      // adjustedDays = max(1, round(1 / ~1.9)) = max(1, 1) = 1 → delta = 0
      // Cap is ceil(1/2) = 1
      expect(Math.abs(delta.wateringDaysDelta)).toBeLessThanOrEqual(1)
      // The moved due day is never the day of the last watering
      expect(
        CareDays.daysBetween(
          plant.lastWateredDay,
          CareDays.addDays(plant.wateringDueDay, delta.wateringDaysDelta)
        )
      ).toBeGreaterThanOrEqual(1)
    })

    it('Overdue plant + acceleration → newNext never goes before now', () => {
      const plant = makeSchedulePlant({
        wateringFrequencyDays: 7,
        isOutdoor: true,
        lastWateredDay: daysFromToday(-20),
        wateringDueDay: daysFromToday(-10), // 10 days overdue
      })
      const ctx = buildWeatherCtx(desertSummerForecast, mockHeatWaveHistory)
      const delta = calculateScheduleDelta(plant, ctx, today)
      // Even with acceleration, the due day stays after the day of the last watering
      expect(
        CareDays.daysBetween(
          plant.lastWateredDay,
          CareDays.addDays(plant.wateringDueDay, delta.wateringDaysDelta)
        )
      ).toBeGreaterThanOrEqual(1)
    })
  })

  describe('fertilization delta', () => {
    it('Fertilization due today + extreme heat → delta = +1', () => {
      const plant = makeSchedulePlant({
        wateringFrequencyDays: 7,
        isOutdoor: true,
        fertilizationFrequencyDays: 30,
        fertilizationDueDay: today,
      })
      const ctx = buildWeatherCtx(desertSummerForecast)
      const delta = calculateScheduleDelta(plant, ctx, today)
      expect(delta.fertilizationDaysDelta).toBe(1)
    })

    it('Fertilization overdue + extreme heat → delta = 0', () => {
      const plant = makeSchedulePlant({
        wateringFrequencyDays: 7,
        isOutdoor: true,
        fertilizationFrequencyDays: 30,
        fertilizationDueDay: daysFromToday(-1),
      })
      const ctx = buildWeatherCtx(desertSummerForecast)
      const delta = calculateScheduleDelta(plant, ctx, today)
      expect(delta.fertilizationDaysDelta).toBe(0)
    })

    it('Fertilization not due → delta = 0 even in extreme heat', () => {
      const plant = makeSchedulePlant({
        wateringFrequencyDays: 7,
        isOutdoor: true,
        fertilizationFrequencyDays: 30,
        fertilizationDueDay: daysFromToday(10),
      })
      const ctx = buildWeatherCtx(desertSummerForecast)
      const delta = calculateScheduleDelta(plant, ctx, today)
      expect(delta.fertilizationDaysDelta).toBe(0)
    })
  })
})
