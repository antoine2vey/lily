import { schedulesFromPlants } from '@lily/api/__tests__/fixtures/care-schedules'
import {
  createTestPlant,
  wateringSpec,
} from '@lily/api/__tests__/fixtures/plants'
import { createTestUser } from '@lily/api/__tests__/fixtures/users'
import {
  buildWeatherCtx,
  parisWinterForecast,
} from '@lily/api/__tests__/fixtures/weather'
import { createMockCanopyRepository } from '@lily/api/__tests__/mocks/canopy.repository'
import { createStubCare } from '@lily/api/__tests__/mocks/care'
import { createMockDelegationRepository } from '@lily/api/__tests__/mocks/delegation.repository'
import { notificationMocks } from '@lily/api/__tests__/mocks/notification-table'
import { createMockPlantRepository } from '@lily/api/__tests__/mocks/plant.repository'
import { MockSqlClientLive } from '@lily/api/__tests__/mocks/sql-client'
import { createMockUserRepository } from '@lily/api/__tests__/mocks/user.repository'
import { DueMove } from '@lily/api/contexts/care'
import type { CareScheduleRow } from '@lily/api/repositories/care-schedule.repository'
import type { WeatherContext } from '@lily/api/services/weather/helpers/get-weather-context'
import {
  readjustCareSchedules,
  weatherScopes,
} from '@lily/api/services/weather-scheduler/readjust-care-schedules'
import type { CareType, WeatherData } from '@lily/shared'
import { Rating, ZoneName } from '@lily/shared'
import { Array, Effect, Layer, Number, pipe } from 'effect'
import { describe, expect, it } from 'vitest'

const oneDayMs = 24 * 60 * 60 * 1000

const weatherUser = createTestUser({
  id: 'weather-user-1',
  weatherEnabled: true,
  latitude: 48.86,
  longitude: 2.35,
  timezone: ZoneName.make('Europe/Paris'),
  careReminders: true,
})

const userScopes = weatherScopes([weatherUser], [])

const indoorRoom = {
  id: 'room-indoor',
  name: 'Living Room',
  // Lux value (bright indirect, level 3) — matches the default plant
  // lightingRating of 3, so the indoor light model sees a well-lit room.
  luminosity: 2000,
  icon: '🏠',
  isOutdoor: false,
}

const outdoorRoom = {
  id: 'room-outdoor',
  name: 'Balcony',
  icon: '🌿',
  luminosity: 40000,
  isOutdoor: true,
}

const dimRoom = {
  id: 'room-dim',
  name: 'Dim Hallway',
  icon: '🌑',
  luminosity: 80,
  isOutdoor: false,
}

const buildContextMap = (
  ctx: WeatherContext
): ReadonlyMap<string, WeatherContext> => new Map([['48.86_2.35', ctx]])

type Plant = ReturnType<typeof createTestPlant>
type MoveCommands = ReturnType<typeof createStubCare>['moved']

const readjust = async (
  plants: Plant[],
  ctx: WeatherContext,
  schedules: CareScheduleRow[] = schedulesFromPlants(plants)
): Promise<MoveCommands> => {
  const care = createStubCare()
  await Effect.runPromise(
    readjustCareSchedules(userScopes, buildContextMap(ctx)).pipe(
      Effect.provide(
        Layer.mergeAll(
          MockSqlClientLive,
          care.layer,
          createMockUserRepository([weatherUser]),
          createMockPlantRepository({
            plants,
            rooms: [indoorRoom, outdoorRoom, dimRoom],
            schedules,
          }),
          notificationMocks([]).repository,
          createMockCanopyRepository(),
          createMockDelegationRepository()
        )
      )
    )
  )
  return care.moved
}

const daysAsked = (
  commands: MoveCommands,
  plantId: string,
  careType: CareType = 'watering'
): number =>
  pipe(
    commands,
    Array.flatMap((command) => command.moves),
    Array.filter(
      (move) => move.plantId === plantId && move.careType === careType
    ),
    Array.map(({ move }) => move),
    Array.filter(DueMove.$is('By')),
    Array.map((move) => move.days),
    Number.sumAll
  )

describe('readjustCareSchedules — full pipeline integration', () => {
  describe('Paris winter: indoor vs outdoor vs no room', () => {
    const now = Date.now()
    const threeDaysAgo = new Date(now - 3 * oneDayMs)
    const originalNext = new Date(now + 4 * oneDayMs) // 7d freq, watered 3d ago → due in 4d

    it('should treat no-room plant as indoor (barely adjust)', async () => {
      const plant = createTestPlant({
        id: 'no-room-winter',
        name: 'No Room Plant',
        category: 'Foliage',
        wateringRating: Rating.make(50),
        remindersEnabled: true,
        userId: weatherUser.id,
        roomId: null,
        diedAt: null,
        deathCause: null,
        deathNote: null,
        scheduleSpecs: [
          wateringSpec({
            frequencyDays: 7,
            lastCareAt: threeDaysAgo,
            nextCareAt: new Date(originalNext),
          }),
        ],
      })

      const ctx = buildWeatherCtx(parisWinterForecast)
      const commands = await readjust([plant], ctx)

      // No room → isOutdoor = false → indoor dampening
      const shiftDays = daysAsked(commands, plant.id)
      expect(shiftDays).toBeGreaterThanOrEqual(0)
      expect(shiftDays).toBeLessThanOrEqual(2)
    })

    it('indoor shift should be much smaller than outdoor shift', async () => {
      const indoorPlant = createTestPlant({
        id: 'indoor-compare',
        name: 'Indoor Compare',
        category: 'Foliage',
        wateringRating: Rating.make(50),
        userId: weatherUser.id,
        roomId: 'room-indoor',
        diedAt: null,
        deathCause: null,
        deathNote: null,
        scheduleSpecs: [
          wateringSpec({
            frequencyDays: 7,
            lastCareAt: threeDaysAgo,
            nextCareAt: new Date(originalNext),
          }),
        ],
      })

      const outdoorPlant = createTestPlant({
        id: 'outdoor-compare',
        name: 'Outdoor Compare',
        category: 'Foliage',
        wateringRating: Rating.make(50),
        userId: weatherUser.id,
        roomId: 'room-outdoor',
        diedAt: null,
        deathCause: null,
        deathNote: null,
        scheduleSpecs: [
          wateringSpec({
            frequencyDays: 7,
            lastCareAt: threeDaysAgo,
            nextCareAt: new Date(originalNext),
          }),
        ],
      })

      const ctx = buildWeatherCtx(parisWinterForecast)
      const commands = await readjust([indoorPlant, outdoorPlant], ctx)

      const indoorShift = daysAsked(commands, indoorPlant.id)
      const outdoorShift = daysAsked(commands, outdoorPlant.id)

      // Outdoor shift should be strictly larger than indoor shift
      expect(outdoorShift).toBeGreaterThan(indoorShift)
    })
  })

  // ─── New location-aware indoor model: signature behaviors end-to-end ─────
  // These assert the NEW indoor light/photoperiod/VPD model all the way through
  // readjustCareSchedules to the move it asks for (not just that it runs).
  describe('indoor model: location-aware behavior (new)', () => {
    const now = Date.now()
    const threeDaysAgo = new Date(now - 3 * oneDayMs)
    const midCycleNext = new Date(now + 4 * oneDayMs)

    // A 7-day forecast dated in a given month (drives photoperiod) with fixed
    // weather. The day-of-year — not the run time — sets the season.
    const datedForecast = (
      isoMonth: string,
      day: Partial<WeatherData>
    ): ReadonlyArray<WeatherData> =>
      Array.makeBy(7, (i) => ({
        date: `${isoMonth}-${String(18 + i).padStart(2, '0')}`,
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
        ...day,
      }))

    // Paris June: long bright days, mild. December: short days, cold, overcast.
    const juneCtx = buildWeatherCtx(
      datedForecast('2026-06', { temperatureMean: 20, cloudCover: 30 })
    )
    const decemberCtx = buildWeatherCtx(
      datedForecast('2026-12', { temperatureMean: 3, cloudCover: 85 })
    )

    const indoorFoliage = (id: string, roomId: string) =>
      createTestPlant({
        id,
        name: id,
        category: 'Foliage',
        wateringRating: Rating.make(50),
        userId: weatherUser.id,
        roomId,
        scheduleSpecs: [
          wateringSpec({
            frequencyDays: 7,
            lastCareAt: threeDaysAgo,
            nextCareAt: new Date(midCycleNext),
          }),
        ],
      })

    const daysFor = async (plant: Plant, ctx: WeatherContext) =>
      daysAsked(await readjust([plant], ctx), plant.id)

    it('waters an indoor plant SOONER in summer than in winter (photoperiod flows through)', async () => {
      const juneDays = await daysFor(
        indoorFoliage('indoor-june', 'room-indoor'),
        juneCtx
      )
      const decemberDays = await daysFor(
        indoorFoliage('indoor-december', 'room-indoor'),
        decemberCtx
      )
      // Long bright summer days → active growth → water sooner → earlier date.
      expect(juneDays).toBeLessThan(decemberDays)
    })

    it('waters a dim-room indoor plant LATER than a bright-room one (room luminosity flows through)', async () => {
      const brightDays = await daysFor(
        indoorFoliage('indoor-bright', 'room-indoor'),
        decemberCtx
      )
      const dimDays = await daysFor(
        indoorFoliage('indoor-dim', 'room-dim'),
        decemberCtx
      )
      // A dim room slows growth → water less often → later date.
      expect(dimDays).toBeGreaterThan(brightDays)
    })

    it('NEVER accelerates a light-starved plant, even in dry heated winter air (dormancy veto)', async () => {
      const days = await daysFor(
        indoorFoliage('indoor-starved', 'room-dim'),
        decemberCtx
      )
      // The veto: a dormant, light-starved plant must never have its watering
      // pulled earlier — cold dry indoor air cannot shorten its schedule.
      expect(days).toBeGreaterThanOrEqual(0)
    })
  })

  describe('plant with reminders disabled', () => {
    it('should still be moved', async () => {
      const now = Date.now()
      const threeDaysAgo = new Date(now - 3 * oneDayMs)
      const originalNext = new Date(now + 4 * oneDayMs)

      const plant = createTestPlant({
        id: 'notif-disabled',
        name: 'Reminders Disabled Plant',
        category: 'Foliage',
        wateringRating: Rating.make(50),
        remindersEnabled: false, // disabled
        userId: weatherUser.id,
        roomId: 'room-outdoor',
        diedAt: null,
        deathCause: null,
        deathNote: null,
        scheduleSpecs: [
          wateringSpec({
            frequencyDays: 7,
            lastCareAt: threeDaysAgo,
            nextCareAt: new Date(originalNext),
          }),
        ],
      })

      const ctx = buildWeatherCtx(parisWinterForecast)
      const commands = await readjust([plant], ctx)

      expect(daysAsked(commands, plant.id)).toBeGreaterThan(0)
    })
  })
})
