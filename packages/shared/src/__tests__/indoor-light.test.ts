/**
 * Unit tests for the indoor light/growth watering-demand model.
 *
 * These exercise the pure functions directly (no repositories, no Effect
 * runtime). Day-of-year is pinned via explicit dates so assertions are
 * deterministic. Northern-hemisphere winter is ~day 41 (mid-Feb), summer is
 * ~day 172 (late Jun).
 */

import { describe, expect, it } from 'vitest'
import {
  calculateIndoorDemandFactor,
  dayLengthHours,
  type IndoorDemandInput,
  lightEnergyFactor,
  orientationFactor,
  roomFitFactor,
  skyFactor,
} from '../domains/weather/indoor-demand'
import type { WeatherData } from '../domains/weather/schema'

const makeDay = (
  overrides: Partial<WeatherData> & { date: string }
): WeatherData => ({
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
  ...overrides,
})

const PARIS = 48.86
const SYDNEY = -33.87
const SINGAPORE = 1.35
const TROMSO = 69.65

const WINTER = 41 // ~Feb 10
const SUMMER = 172 // ~Jun 21
const SOLSTICE_DEC = 355 // ~Dec 21

describe('dayLengthHours', () => {
  it('Paris: short winter days, long summer days', () => {
    const winter = dayLengthHours(PARIS, SOLSTICE_DEC)
    const summer = dayLengthHours(PARIS, SUMMER)
    expect(winter).toBeGreaterThan(7)
    expect(winter).toBeLessThan(9)
    expect(summer).toBeGreaterThan(15)
    expect(summer).toBeLessThan(16.5)
    expect(summer).toBeGreaterThan(winter)
  })
})

describe('lightEnergyFactor', () => {
  it('winter < 1 < summer for a mid-latitude plant', () => {
    const winter = lightEnergyFactor(PARIS, WINTER, 'Foliage')
    const summer = lightEnergyFactor(PARIS, SUMMER, 'Foliage')
    expect(winter).toBeLessThan(1)
    expect(summer).toBeGreaterThan(1)
  })

  it('stays within [0.8, 1.2]', () => {
    for (const lat of [PARIS, SYDNEY, SINGAPORE, TROMSO]) {
      for (const doy of [WINTER, SUMMER, SOLSTICE_DEC, 1, 200]) {
        const f = lightEnergyFactor(lat, doy, 'Tropical')
        expect(f).toBeGreaterThanOrEqual(0.8)
        expect(f).toBeLessThanOrEqual(1.2)
      }
    }
  })
})

describe('orientationFactor', () => {
  it('null / unknown orientation is neutral', () => {
    expect(orientationFactor(PARIS, WINTER, null)).toBe(1)
    expect(orientationFactor(PARIS, WINTER, 'banana')).toBe(1)
  })

  it('hemisphere-aware: N window favoured in southern hemisphere', () => {
    // Southern-hemisphere winter (~June): the equator-facing wall is North.
    const north = orientationFactor(SYDNEY, SUMMER, 'N')
    const south = orientationFactor(SYDNEY, SUMMER, 'S')
    expect(north).toBeGreaterThan(south)
  })
})

describe('roomFitFactor', () => {
  it('null luminosity is neutral with gap 0', () => {
    expect(roomFitFactor(null, 50, 'Foliage')).toEqual({ factor: 1, gap: 0 })
  })

  it('matched room/plant level → neutral; dimmer → lower; brighter → higher', () => {
    // lightingRating 50 → need level 3 (2000 lux)
    expect(roomFitFactor(2000, 50, 'Foliage').factor).toBeCloseTo(1, 5)
    expect(roomFitFactor(100, 50, 'Foliage').factor).toBeLessThan(1) // dim
    expect(roomFitFactor(40000, 50, 'Foliage').factor).toBeGreaterThan(1) // bright
  })
})

describe('skyFactor', () => {
  it('falls back to neutral when no cloud or radiation data', () => {
    expect(skyFactor(makeDay({ date: '2026-02-10' }), [])).toBe(1)
  })
})

describe('calculateIndoorDemandFactor', () => {
  const base = (
    overrides: Partial<IndoorDemandInput> & { day: WeatherData }
  ): IndoorDemandInput => ({
    latitude: PARIS,
    recentHistory: [],
    category: 'Foliage',
    roomLuminosity: 2000,
    roomOrientation: null,
    lightingRating: 50,
    humidityRating: 50,
    ...overrides,
  })

  it('an outdoor heat wave does NOT accelerate a well-lit indoor plant', () => {
    // Same indoor plant, same summer date — only outdoor temperature differs.
    const hot = calculateIndoorDemandFactor(
      base({ day: makeDay({ date: '2026-06-21', temperatureMean: 36 }) })
    )
    const mild = calculateIndoorDemandFactor(
      base({ day: makeDay({ date: '2026-06-21', temperatureMean: 18 }) })
    )
    // Outdoor temperature only nudges demand via indoor VPD — no big swing.
    expect(Math.abs(hot - mild)).toBeLessThan(0.15)
  })

  it('an unparseable date degrades gracefully (no throw, bounded)', () => {
    const demand = calculateIndoorDemandFactor(
      base({ day: makeDay({ date: 'garbage', temperatureMean: 18 }) })
    )
    expect(demand).toBeGreaterThanOrEqual(0.62)
    expect(demand).toBeLessThanOrEqual(1.4)
  })
})
