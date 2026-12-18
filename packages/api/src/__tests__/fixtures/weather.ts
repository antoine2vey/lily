import type { PlantForScheduleDelta } from '@lily/api/services/weather/algorithm/adjustment'
import type { WeatherContext } from '@lily/api/services/weather/helpers/get-weather-context'
import {
  CareDay,
  CareDays,
  type WeatherData,
  type WeatherForecast,
} from '@lily/shared'

// Standard moderate weather day
export const mockWeatherDataModerate: WeatherData = {
  date: '2026-02-10',
  temperatureMin: 10,
  temperatureMax: 22,
  temperatureMean: 16,
  humidity: 65,
  windSpeed: 3,
  precipitation: 0,
  solarRadiation: 15,
  et0: 3.5,
  cloudCover: 40,
  soilTemperature: 14,
}

// Hot day (above TEMP_HIGH_C = 29.4°C)
export const mockWeatherDataHot: WeatherData = {
  date: '2026-02-09',
  temperatureMin: 22,
  temperatureMax: 35,
  temperatureMean: 31,
  humidity: 45,
  windSpeed: 3,
  precipitation: 0,
  solarRadiation: 22,
  et0: 6.0,
  cloudCover: 10,
  soilTemperature: 25,
}

// Cold day (below TEMP_LOW_C = 15.6°C)
export const mockWeatherDataCold: WeatherData = {
  date: '2026-02-08',
  temperatureMin: 2,
  temperatureMax: 10,
  temperatureMean: 6,
  humidity: 75,
  windSpeed: 2,
  precipitation: 1,
  solarRadiation: 5,
  et0: 1.0,
  cloudCover: 80,
  soilTemperature: 5,
}

// Rainy day (>6mm precipitation)
export const mockWeatherDataRainy: WeatherData = {
  date: '2026-02-07',
  temperatureMin: 12,
  temperatureMax: 18,
  temperatureMean: 15,
  humidity: 90,
  windSpeed: 4,
  precipitation: 12,
  solarRadiation: 6,
  et0: 1.5,
  cloudCover: 95,
  soilTemperature: 12,
}

// High humidity day (>80%)
export const mockWeatherDataHumid: WeatherData = {
  date: '2026-02-06',
  temperatureMin: 18,
  temperatureMax: 25,
  temperatureMean: 22,
  humidity: 88,
  windSpeed: 1.5,
  precipitation: 0,
  solarRadiation: 12,
  et0: 2.5,
  cloudCover: 60,
  soilTemperature: 18,
}

// Low humidity day (<50%)
export const mockWeatherDataDry: WeatherData = {
  date: '2026-02-05',
  temperatureMin: 15,
  temperatureMax: 28,
  temperatureMean: 22,
  humidity: 35,
  windSpeed: 4,
  precipitation: 0,
  solarRadiation: 20,
  et0: 5.0,
  cloudCover: 15,
  soilTemperature: 18,
}

// Windy day (>5 m/s)
export const mockWeatherDataWindy: WeatherData = {
  date: '2026-02-04',
  temperatureMin: 12,
  temperatureMax: 20,
  temperatureMean: 16,
  humidity: 55,
  windSpeed: 8,
  precipitation: 0,
  solarRadiation: 14,
  et0: 4.0,
  cloudCover: 30,
  soilTemperature: 13,
}

// Calm day (<2 m/s wind)
export const mockWeatherDataCalm: WeatherData = {
  date: '2026-02-03',
  temperatureMin: 14,
  temperatureMax: 22,
  temperatureMean: 18,
  humidity: 60,
  windSpeed: 1,
  precipitation: 0,
  solarRadiation: 16,
  et0: 2.8,
  cloudCover: 35,
  soilTemperature: 15,
}

// Extreme heat for fertilization skip (>30°C max)
export const mockWeatherDataExtremeHeat: WeatherData = {
  date: '2026-02-02',
  temperatureMin: 25,
  temperatureMax: 38,
  temperatureMean: 32,
  humidity: 30,
  windSpeed: 3,
  precipitation: 0,
  solarRadiation: 24,
  et0: 7.0,
  cloudCover: 5,
  soilTemperature: 28,
}

// Extreme cold for fertilization skip (<5°C min)
export const mockWeatherDataExtremeCold: WeatherData = {
  date: '2026-02-01',
  temperatureMin: 2,
  temperatureMax: 8,
  temperatureMean: 5,
  humidity: 80,
  windSpeed: 5,
  precipitation: 3,
  solarRadiation: 3,
  et0: 0.5,
  cloudCover: 90,
  soilTemperature: 3,
}

// 3+ consecutive hot days for heat wave detection
export const mockHeatWaveHistory: ReadonlyArray<WeatherData> = [
  { ...mockWeatherDataHot, date: '2026-02-10' },
  { ...mockWeatherDataHot, date: '2026-02-09' },
  { ...mockWeatherDataHot, date: '2026-02-08' },
  { ...mockWeatherDataHot, date: '2026-02-07' },
]

// Standard 7-day forecast
export const mockForecast: WeatherForecast = {
  latitude: 48.86,
  longitude: 2.35,
  daily: [
    mockWeatherDataModerate,
    { ...mockWeatherDataModerate, date: '2026-02-11' },
    { ...mockWeatherDataModerate, date: '2026-02-12' },
    { ...mockWeatherDataModerate, date: '2026-02-13' },
    { ...mockWeatherDataModerate, date: '2026-02-14' },
    { ...mockWeatherDataModerate, date: '2026-02-15' },
    { ...mockWeatherDataModerate, date: '2026-02-16' },
  ],
}

// Forecast with rain tomorrow
export const mockForecastWithRain: WeatherForecast = {
  latitude: 48.86,
  longitude: 2.35,
  daily: [
    mockWeatherDataModerate,
    { ...mockWeatherDataRainy, date: '2026-02-11' },
    { ...mockWeatherDataModerate, date: '2026-02-12' },
  ],
}

const makeDay = (
  dayOffset: number,
  overrides: Partial<WeatherData>
): WeatherData => ({
  date: `2026-02-${String(10 + dayOffset).padStart(2, '0')}`,
  temperatureMin: 10,
  temperatureMax: 22,
  temperatureMean: 16,
  humidity: 65,
  windSpeed: 3,
  precipitation: 0,
  solarRadiation: 15,
  et0: 3.5,
  cloudCover: 40,
  soilTemperature: 14,
  ...overrides,
})

// Paris winter: 7 days of 3-8°C, 70-80% humidity, occasional light rain
export const parisWinterForecast: ReadonlyArray<WeatherData> = [
  makeDay(0, {
    temperatureMin: 1,
    temperatureMax: 6,
    temperatureMean: 3,
    humidity: 78,
    windSpeed: 2.5,
    precipitation: 0,
    et0: 0.6,
    cloudCover: 85,
    soilTemperature: 4,
  }),
  makeDay(1, {
    temperatureMin: 2,
    temperatureMax: 7,
    temperatureMean: 5,
    humidity: 75,
    windSpeed: 3,
    precipitation: 2,
    et0: 0.7,
    cloudCover: 80,
    soilTemperature: 4,
  }),
  makeDay(2, {
    temperatureMin: 0,
    temperatureMax: 5,
    temperatureMean: 3,
    humidity: 80,
    windSpeed: 2,
    precipitation: 4,
    et0: 0.5,
    cloudCover: 90,
    soilTemperature: 3,
  }),
  makeDay(3, {
    temperatureMin: 3,
    temperatureMax: 8,
    temperatureMean: 6,
    humidity: 72,
    windSpeed: 3.5,
    precipitation: 0,
    et0: 0.8,
    cloudCover: 70,
    soilTemperature: 5,
  }),
  makeDay(4, {
    temperatureMin: 1,
    temperatureMax: 6,
    temperatureMean: 4,
    humidity: 76,
    windSpeed: 2,
    precipitation: 0,
    et0: 0.6,
    cloudCover: 75,
    soilTemperature: 4,
  }),
  makeDay(5, {
    temperatureMin: 2,
    temperatureMax: 7,
    temperatureMean: 5,
    humidity: 74,
    windSpeed: 3,
    precipitation: 3,
    et0: 0.7,
    cloudCover: 80,
    soilTemperature: 4,
  }),
  makeDay(6, {
    temperatureMin: 3,
    temperatureMax: 8,
    temperatureMean: 5,
    humidity: 70,
    windSpeed: 2.5,
    precipitation: 0,
    et0: 0.8,
    cloudCover: 65,
    soilTemperature: 5,
  }),
]

// Paris summer: 7 days of 22-28°C, 50-60% humidity, dry
export const parisSummerForecast: ReadonlyArray<WeatherData> = [
  makeDay(0, {
    temperatureMin: 18,
    temperatureMax: 26,
    temperatureMean: 22,
    humidity: 55,
    windSpeed: 3,
    precipitation: 0,
    et0: 4.5,
    cloudCover: 25,
    soilTemperature: 20,
  }),
  makeDay(1, {
    temperatureMin: 19,
    temperatureMax: 27,
    temperatureMean: 23,
    humidity: 52,
    windSpeed: 3.5,
    precipitation: 0,
    et0: 4.8,
    cloudCover: 20,
    soilTemperature: 21,
  }),
  makeDay(2, {
    temperatureMin: 20,
    temperatureMax: 28,
    temperatureMean: 24,
    humidity: 50,
    windSpeed: 2.5,
    precipitation: 0,
    et0: 5.0,
    cloudCover: 15,
    soilTemperature: 22,
  }),
  makeDay(3, {
    temperatureMin: 19,
    temperatureMax: 26,
    temperatureMean: 23,
    humidity: 58,
    windSpeed: 3,
    precipitation: 0,
    et0: 4.5,
    cloudCover: 30,
    soilTemperature: 21,
  }),
  makeDay(4, {
    temperatureMin: 18,
    temperatureMax: 25,
    temperatureMean: 22,
    humidity: 60,
    windSpeed: 4,
    precipitation: 0,
    et0: 4.2,
    cloudCover: 35,
    soilTemperature: 20,
  }),
  makeDay(5, {
    temperatureMin: 20,
    temperatureMax: 27,
    temperatureMean: 24,
    humidity: 53,
    windSpeed: 3,
    precipitation: 0,
    et0: 4.8,
    cloudCover: 20,
    soilTemperature: 22,
  }),
  makeDay(6, {
    temperatureMin: 19,
    temperatureMax: 26,
    temperatureMean: 23,
    humidity: 56,
    windSpeed: 3.5,
    precipitation: 0,
    et0: 4.5,
    cloudCover: 25,
    soilTemperature: 21,
  }),
]

// Desert summer: 7 days of 35-42°C, 10-20% humidity, no rain, high wind
export const desertSummerForecast: ReadonlyArray<WeatherData> = [
  makeDay(0, {
    temperatureMin: 28,
    temperatureMax: 40,
    temperatureMean: 35,
    humidity: 12,
    windSpeed: 7,
    precipitation: 0,
    et0: 9.0,
    cloudCover: 5,
    soilTemperature: 32,
  }),
  makeDay(1, {
    temperatureMin: 30,
    temperatureMax: 42,
    temperatureMean: 37,
    humidity: 10,
    windSpeed: 6.5,
    precipitation: 0,
    et0: 9.5,
    cloudCover: 3,
    soilTemperature: 34,
  }),
  makeDay(2, {
    temperatureMin: 29,
    temperatureMax: 41,
    temperatureMean: 36,
    humidity: 15,
    windSpeed: 8,
    precipitation: 0,
    et0: 9.2,
    cloudCover: 5,
    soilTemperature: 33,
  }),
  makeDay(3, {
    temperatureMin: 27,
    temperatureMax: 38,
    temperatureMean: 33,
    humidity: 18,
    windSpeed: 6,
    precipitation: 0,
    et0: 8.5,
    cloudCover: 10,
    soilTemperature: 31,
  }),
  makeDay(4, {
    temperatureMin: 30,
    temperatureMax: 42,
    temperatureMean: 37,
    humidity: 11,
    windSpeed: 7.5,
    precipitation: 0,
    et0: 9.8,
    cloudCover: 2,
    soilTemperature: 35,
  }),
  makeDay(5, {
    temperatureMin: 29,
    temperatureMax: 40,
    temperatureMean: 35,
    humidity: 14,
    windSpeed: 6,
    precipitation: 0,
    et0: 9.0,
    cloudCover: 5,
    soilTemperature: 33,
  }),
  makeDay(6, {
    temperatureMin: 28,
    temperatureMax: 39,
    temperatureMean: 34,
    humidity: 16,
    windSpeed: 7,
    precipitation: 0,
    et0: 8.8,
    cloudCover: 8,
    soilTemperature: 32,
  }),
]

// Tropical monsoon: 7 days of 28-33°C, 90-95% humidity, heavy daily rain
export const tropicalMonsoonForecast: ReadonlyArray<WeatherData> = [
  makeDay(0, {
    temperatureMin: 25,
    temperatureMax: 32,
    temperatureMean: 29,
    humidity: 92,
    windSpeed: 2,
    precipitation: 15,
    et0: 3.0,
    cloudCover: 80,
    soilTemperature: 26,
  }),
  makeDay(1, {
    temperatureMin: 26,
    temperatureMax: 33,
    temperatureMean: 30,
    humidity: 94,
    windSpeed: 1.5,
    precipitation: 18,
    et0: 2.8,
    cloudCover: 85,
    soilTemperature: 27,
  }),
  makeDay(2, {
    temperatureMin: 25,
    temperatureMax: 31,
    temperatureMean: 28,
    humidity: 95,
    windSpeed: 2.5,
    precipitation: 20,
    et0: 2.5,
    cloudCover: 90,
    soilTemperature: 26,
  }),
  makeDay(3, {
    temperatureMin: 26,
    temperatureMax: 32,
    temperatureMean: 29,
    humidity: 91,
    windSpeed: 2,
    precipitation: 12,
    et0: 3.0,
    cloudCover: 75,
    soilTemperature: 27,
  }),
  makeDay(4, {
    temperatureMin: 25,
    temperatureMax: 31,
    temperatureMean: 28,
    humidity: 93,
    windSpeed: 1.5,
    precipitation: 16,
    et0: 2.7,
    cloudCover: 85,
    soilTemperature: 26,
  }),
  makeDay(5, {
    temperatureMin: 26,
    temperatureMax: 33,
    temperatureMean: 30,
    humidity: 90,
    windSpeed: 2,
    precipitation: 10,
    et0: 3.2,
    cloudCover: 70,
    soilTemperature: 27,
  }),
  makeDay(6, {
    temperatureMin: 25,
    temperatureMax: 32,
    temperatureMean: 29,
    humidity: 92,
    windSpeed: 2.5,
    precipitation: 14,
    et0: 2.9,
    cloudCover: 80,
    soilTemperature: 26,
  }),
]

// Nordic winter: 7 days of -5 to 2°C, 80% humidity, snow/light precip
export const nordicWinterForecast: ReadonlyArray<WeatherData> = [
  makeDay(0, {
    temperatureMin: -5,
    temperatureMax: 0,
    temperatureMean: -2,
    humidity: 82,
    windSpeed: 4,
    precipitation: 2,
    et0: 0.3,
    cloudCover: 90,
    soilTemperature: 0,
  }),
  makeDay(1, {
    temperatureMin: -3,
    temperatureMax: 2,
    temperatureMean: 0,
    humidity: 78,
    windSpeed: 3.5,
    precipitation: 1,
    et0: 0.4,
    cloudCover: 85,
    soilTemperature: 1,
  }),
  makeDay(2, {
    temperatureMin: -4,
    temperatureMax: 1,
    temperatureMean: -1,
    humidity: 80,
    windSpeed: 5,
    precipitation: 3,
    et0: 0.3,
    cloudCover: 92,
    soilTemperature: 0,
  }),
  makeDay(3, {
    temperatureMin: -2,
    temperatureMax: 2,
    temperatureMean: 0,
    humidity: 80,
    windSpeed: 4,
    precipitation: 0,
    et0: 0.4,
    cloudCover: 80,
    soilTemperature: 1,
  }),
  makeDay(4, {
    temperatureMin: -5,
    temperatureMax: -1,
    temperatureMean: -3,
    humidity: 82,
    windSpeed: 5,
    precipitation: 2,
    et0: 0.2,
    cloudCover: 95,
    soilTemperature: -1,
  }),
  makeDay(5, {
    temperatureMin: -3,
    temperatureMax: 1,
    temperatureMean: -1,
    humidity: 80,
    windSpeed: 3,
    precipitation: 1,
    et0: 0.3,
    cloudCover: 88,
    soilTemperature: 0,
  }),
  makeDay(6, {
    temperatureMin: -1,
    temperatureMax: 2,
    temperatureMean: 1,
    humidity: 78,
    windSpeed: 4,
    precipitation: 0,
    et0: 0.5,
    cloudCover: 75,
    soilTemperature: 1,
  }),
]

// 7 cold days (for testing delta on a full cold week)
export const coldWeekForecast: ReadonlyArray<WeatherData> = [
  makeDay(0, {
    temperatureMin: 2,
    temperatureMax: 8,
    temperatureMean: 5,
    humidity: 78,
    windSpeed: 3,
    precipitation: 0,
    et0: 0.8,
    cloudCover: 80,
    soilTemperature: 4,
  }),
  makeDay(1, {
    temperatureMin: 1,
    temperatureMax: 7,
    temperatureMean: 4,
    humidity: 80,
    windSpeed: 2.5,
    precipitation: 1,
    et0: 0.7,
    cloudCover: 85,
    soilTemperature: 3,
  }),
  makeDay(2, {
    temperatureMin: 3,
    temperatureMax: 9,
    temperatureMean: 6,
    humidity: 75,
    windSpeed: 3.5,
    precipitation: 0,
    et0: 0.9,
    cloudCover: 70,
    soilTemperature: 5,
  }),
  makeDay(3, {
    temperatureMin: 0,
    temperatureMax: 6,
    temperatureMean: 3,
    humidity: 82,
    windSpeed: 2,
    precipitation: 2,
    et0: 0.6,
    cloudCover: 88,
    soilTemperature: 3,
  }),
  makeDay(4, {
    temperatureMin: 2,
    temperatureMax: 8,
    temperatureMean: 5,
    humidity: 77,
    windSpeed: 3,
    precipitation: 0,
    et0: 0.8,
    cloudCover: 75,
    soilTemperature: 4,
  }),
  makeDay(5, {
    temperatureMin: 1,
    temperatureMax: 7,
    temperatureMean: 4,
    humidity: 80,
    windSpeed: 4,
    precipitation: 1,
    et0: 0.7,
    cloudCover: 82,
    soilTemperature: 3,
  }),
  makeDay(6, {
    temperatureMin: 3,
    temperatureMax: 9,
    temperatureMean: 6,
    humidity: 74,
    windSpeed: 3,
    precipitation: 0,
    et0: 0.9,
    cloudCover: 68,
    soilTemperature: 5,
  }),
]

// 7 hot days (for testing delta on a full hot week)
export const hotWeekForecast: ReadonlyArray<WeatherData> = [
  makeDay(0, {
    temperatureMin: 24,
    temperatureMax: 35,
    temperatureMean: 31,
    humidity: 40,
    windSpeed: 3,
    precipitation: 0,
    et0: 6.5,
    cloudCover: 10,
    soilTemperature: 26,
  }),
  makeDay(1, {
    temperatureMin: 25,
    temperatureMax: 36,
    temperatureMean: 32,
    humidity: 38,
    windSpeed: 3.5,
    precipitation: 0,
    et0: 7.0,
    cloudCover: 8,
    soilTemperature: 27,
  }),
  makeDay(2, {
    temperatureMin: 23,
    temperatureMax: 34,
    temperatureMean: 30,
    humidity: 42,
    windSpeed: 2.5,
    precipitation: 0,
    et0: 6.2,
    cloudCover: 15,
    soilTemperature: 25,
  }),
  makeDay(3, {
    temperatureMin: 24,
    temperatureMax: 35,
    temperatureMean: 31,
    humidity: 40,
    windSpeed: 3,
    precipitation: 0,
    et0: 6.5,
    cloudCover: 10,
    soilTemperature: 26,
  }),
  makeDay(4, {
    temperatureMin: 25,
    temperatureMax: 37,
    temperatureMean: 33,
    humidity: 35,
    windSpeed: 4,
    precipitation: 0,
    et0: 7.5,
    cloudCover: 5,
    soilTemperature: 28,
  }),
  makeDay(5, {
    temperatureMin: 24,
    temperatureMax: 35,
    temperatureMean: 31,
    humidity: 40,
    windSpeed: 3,
    precipitation: 0,
    et0: 6.5,
    cloudCover: 10,
    soilTemperature: 26,
  }),
  makeDay(6, {
    temperatureMin: 23,
    temperatureMax: 34,
    temperatureMean: 30,
    humidity: 43,
    windSpeed: 3.5,
    precipitation: 0,
    et0: 6.2,
    cloudCover: 12,
    soilTemperature: 25,
  }),
]

export const buildWeatherCtx = (
  forecast: ReadonlyArray<WeatherData>,
  recentHistory: ReadonlyArray<WeatherData> = []
): WeatherContext => ({
  currentWeather: forecast[0] ?? mockWeatherDataModerate,
  recentHistory,
  forecast,
})

export const SCHEDULE_TODAY = CareDay.make('2026-02-10')

export const daysFromToday = (days: number): CareDay =>
  CareDays.addDays(SCHEDULE_TODAY, days)

export const makeSchedulePlant = (
  overrides: Partial<PlantForScheduleDelta> & {
    wateringFrequencyDays: number
    isOutdoor: boolean
  }
): PlantForScheduleDelta => {
  const freq = overrides.wateringFrequencyDays
  return {
    id: 'test-plant',
    category: 'Foliage',
    wateringRating: 50,
    lastWateredDay: daysFromToday(-3),
    wateringDueDay: daysFromToday(freq - 3),
    fertilizationDueDay: null,
    fertilizationFrequencyDays: null,
    ...overrides,
  }
}

// Indoor Foliage 7d (wateringRating 3) — typical houseplant
export const indoorFoliage7d = makeSchedulePlant({
  id: 'indoor-foliage-7d',
  category: 'Foliage',
  wateringFrequencyDays: 7,
  wateringRating: 50,
  isOutdoor: false,
})

// Outdoor Foliage 7d (wateringRating 3)
export const outdoorFoliage7d = makeSchedulePlant({
  id: 'outdoor-foliage-7d',
  category: 'Foliage',
  wateringFrequencyDays: 7,
  wateringRating: 50,
  isOutdoor: true,
})
