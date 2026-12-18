import {
  createTestMembership,
  mockCanopyId,
} from '@lily/api/__tests__/fixtures/canopies'
import { schedulesFromPlants } from '@lily/api/__tests__/fixtures/care-schedules'
import {
  fertilizationSpec,
  type TestPlant,
  wateringSpec,
} from '@lily/api/__tests__/fixtures/plants'
import { createTestUser, mockUsers } from '@lily/api/__tests__/fixtures/users'
import { createMockCanopyRepository } from '@lily/api/__tests__/mocks/canopy.repository'
import { createMockCareLogRepository } from '@lily/api/__tests__/mocks/care-log.repository'
import { createMockCareScheduleRepository } from '@lily/api/__tests__/mocks/care-schedule.repository'
import { createMockPlantRepository } from '@lily/api/__tests__/mocks/plant.repository'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { createMockUserRepository } from '@lily/api/__tests__/mocks/user.repository'
import { findCareTasks } from '@lily/api/services/care-tasks/endpoints/find-care-tasks'
import { CARE_TASK_WINDOW_DAYS, Rating, ZoneName } from '@lily/shared'
import { mintStoredRef } from '@lily/shared/services/file/stored-ref-mint'
import { Array, Effect, Layer } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const createMockPlantsForCareTasks = (referenceDate: Date): TestPlant[] => {
  const yesterday = new Date(referenceDate)
  yesterday.setDate(yesterday.getDate() - 1)

  const today = new Date(referenceDate)
  today.setHours(12, 0, 0, 0)

  const tomorrow = new Date(referenceDate)
  tomorrow.setDate(tomorrow.getDate() + 1)

  const inThreeDays = new Date(referenceDate)
  inThreeDays.setDate(inThreeDays.getDate() + 3)

  const nextWeek = new Date(referenceDate)
  nextWeek.setDate(nextWeek.getDate() + 10)

  return [
    {
      id: 'plant-1',
      name: 'Monstera',
      description: 'A tropical plant',
      imageUrl: mintStoredRef('https://example.com/monstera.jpg'),
      category: 'tropical',
      dateAdded: new Date('2024-01-01'),
      updatedAt: new Date('2024-01-01'),
      humidityRating: Rating.make(4),
      lightingRating: Rating.make(3),
      petToxicityRating: Rating.make(2),
      wateringRating: Rating.make(3),
      health: 'HEALTHY',
      scheduleSpecs: [
        wateringSpec({
          frequencyDays: 7,
          lastCareAt: new Date('2024-01-10'),
          nextCareAt: yesterday, // Overdue
        }),
        fertilizationSpec({
          frequencyDays: 30,
          lastCareAt: new Date('2024-01-01'),
          nextCareAt: tomorrow, // Upcoming
        }),
      ],
      remindersEnabled: true,
      isFavorite: false,
      potWidthCm: null,
      potHeightCm: null,
      roomId: null,
      diedAt: null,
      deathCause: null,
      deathNote: null,
      userId: 'user-1',
      canopyId: null,
      createdByUserId: 'user-1',
    },
    {
      id: 'plant-2',
      name: 'Snake Plant',
      description: 'Low maintenance',
      imageUrl: null,
      category: 'succulent',
      dateAdded: new Date('2024-01-02'),
      updatedAt: new Date('2024-01-02'),
      humidityRating: Rating.make(2),
      lightingRating: Rating.make(2),
      petToxicityRating: Rating.make(3),
      wateringRating: Rating.make(1),
      health: 'THRIVING',
      scheduleSpecs: [
        wateringSpec({
          frequencyDays: 14,
          lastCareAt: new Date('2024-01-01'),
          nextCareAt: today, // Today
        }),
      ],
      remindersEnabled: true,
      isFavorite: false,
      potWidthCm: null,
      potHeightCm: null,
      roomId: null,
      diedAt: null,
      deathCause: null,
      deathNote: null,
      userId: 'user-1',
      canopyId: null,
      createdByUserId: 'user-1',
    },
    {
      id: 'plant-3',
      name: 'Fiddle Leaf Fig',
      description: null,
      imageUrl: null,
      category: 'tropical',
      dateAdded: new Date('2024-01-03'),
      updatedAt: new Date('2024-01-03'),
      humidityRating: Rating.make(4),
      lightingRating: Rating.make(4),
      petToxicityRating: Rating.make(2),
      wateringRating: Rating.make(4),
      health: 'HEALTHY',
      scheduleSpecs: [
        wateringSpec({
          frequencyDays: 10,
          lastCareAt: new Date('2024-01-01'),
          nextCareAt: inThreeDays, // Upcoming
        }),
        fertilizationSpec({
          frequencyDays: 14,
          lastCareAt: null,
          nextCareAt: inThreeDays, // Upcoming
        }),
      ],
      remindersEnabled: true,
      isFavorite: false,
      potWidthCm: null,
      potHeightCm: null,
      roomId: null,
      diedAt: null,
      deathCause: null,
      deathNote: null,
      userId: 'user-1',
      canopyId: null,
      createdByUserId: 'user-1',
    },
    {
      id: 'plant-4',
      name: 'Cactus',
      description: 'Desert plant',
      imageUrl: null,
      category: 'succulent',
      dateAdded: new Date('2024-01-04'),
      updatedAt: new Date('2024-01-04'),
      humidityRating: Rating.make(1),
      lightingRating: Rating.make(5),
      petToxicityRating: Rating.make(1),
      wateringRating: Rating.make(1),
      health: 'THRIVING',
      scheduleSpecs: [
        wateringSpec({
          frequencyDays: 30,
          lastCareAt: new Date('2024-01-01'),
          nextCareAt: nextWeek, // Beyond 7-day window
        }),
      ],
      remindersEnabled: true,
      isFavorite: false,
      potWidthCm: null,
      potHeightCm: null,
      roomId: null,
      diedAt: null,
      deathCause: null,
      deathNote: null,
      userId: 'user-1',
      canopyId: null,
      createdByUserId: 'user-1',
    },
    {
      id: 'plant-5',
      name: 'Other User Plant',
      description: 'Belongs to another user',
      imageUrl: null,
      category: 'tropical',
      dateAdded: new Date('2024-01-05'),
      updatedAt: new Date('2024-01-05'),
      humidityRating: Rating.make(3),
      lightingRating: Rating.make(3),
      petToxicityRating: Rating.make(0),
      wateringRating: Rating.make(3),
      health: 'HEALTHY',
      scheduleSpecs: [
        wateringSpec({
          frequencyDays: 7,
          lastCareAt: new Date('2024-01-01'),
          nextCareAt: yesterday, // Overdue but belongs to user-2
        }),
      ],
      remindersEnabled: true,
      isFavorite: false,
      potWidthCm: null,
      potHeightCm: null,
      roomId: null,
      diedAt: null,
      deathCause: null,
      deathNote: null,
      userId: 'user-2',
      canopyId: null,
      createdByUserId: 'user-2',
    },
  ]
}

// Fixed reference date for all tests: Wed Jan 29, 2025 at 14:00 UTC
const REFERENCE_DATE = new Date('2025-01-29T14:00:00Z')

describe('findCareTasks', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(REFERENCE_DATE)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const createTestLayer = (
    userId = 'user-1',
    plants = createMockPlantsForCareTasks(REFERENCE_DATE)
  ) =>
    Layer.mergeAll(
      createMockCanopyRepository([]),
      createMockCareLogRepository([]),
      createMockPlantRepository({ plants }),
      createMockCareScheduleRepository({
        schedules: schedulesFromPlants(plants),
        plants,
      }),
      createMockCurrentUser({ id: userId }),
      createMockUserRepository([...mockUsers])
    )

  it('should include overdue watering tasks', async () => {
    const result = await Effect.runPromise(
      findCareTasks(false).pipe(Effect.provide(createTestLayer()))
    )

    // plant-1 has nextWateringAt = yesterday (overdue)
    const overdueWater = Array.findFirst(
      result.overdue,
      (t) => t.plantId === 'plant-1' && t.type === 'watering'
    )

    expect(overdueWater._tag).toBe('Some')
  })

  it('should include today watering tasks', async () => {
    const result = await Effect.runPromise(
      findCareTasks(false).pipe(Effect.provide(createTestLayer()))
    )

    // plant-2 has nextWateringAt = today
    const todayWater = Array.findFirst(
      result.today,
      (t) => t.plantId === 'plant-2' && t.type === 'watering'
    )

    expect(todayWater._tag).toBe('Some')
  })

  it('should include upcoming fertilization tasks', async () => {
    const result = await Effect.runPromise(
      findCareTasks(false).pipe(Effect.provide(createTestLayer()))
    )

    // plant-1 has nextFertilizationAt = tomorrow (upcoming)
    const weekFertilize = Array.findFirst(
      result.upcoming,
      (t) => t.plantId === 'plant-1' && t.type === 'fertilization'
    )

    expect(weekFertilize._tag).toBe('Some')
  })

  it('should generate correct task IDs', async () => {
    const result = await Effect.runPromise(
      findCareTasks(false).pipe(Effect.provide(createTestLayer()))
    )

    const allTasks = [...result.overdue, ...result.today, ...result.upcoming]
    Array.forEach(allTasks, (task) => {
      expect(task.id).toBe(`${task.plantId}-${task.type}`)
    })
  })

  it('should include plant name and image URL in tasks', async () => {
    const result = await Effect.runPromise(
      findCareTasks(false).pipe(Effect.provide(createTestLayer()))
    )

    // plant-1 has an imageUrl
    const task = Array.findFirst(result.overdue, (t) => t.plantId === 'plant-1')

    if (task._tag === 'Some') {
      expect(task.value.plantName).toBe('Monstera')
      expect(task.value.plantImageUrl).toBe('https://example.com/monstera.jpg')
    }
  })

  describe('edge cases', () => {
    it('should fallback timezone to UTC when user has null timezone', async () => {
      const tomorrow = new Date(REFERENCE_DATE)
      tomorrow.setDate(tomorrow.getDate() + 1)

      const plants: TestPlant[] = [
        {
          id: 'plant-tz-null',
          name: 'Null TZ Plant',
          description: null,
          imageUrl: null,
          category: 'tropical',
          dateAdded: new Date('2024-01-01'),
          updatedAt: new Date('2024-01-01'),
          humidityRating: Rating.make(3),
          lightingRating: Rating.make(3),
          petToxicityRating: Rating.make(0),
          wateringRating: Rating.make(3),
          health: 'HEALTHY',
          scheduleSpecs: [
            wateringSpec({
              frequencyDays: 7,
              lastCareAt: new Date('2024-01-01'),
              nextCareAt: tomorrow,
            }),
          ],
          remindersEnabled: true,
          isFavorite: false,
          potWidthCm: null,
          potHeightCm: null,
          roomId: null,
          diedAt: null,
          deathCause: null,
          deathNote: null,
          userId: 'user-null-tz',
          canopyId: null,
          createdByUserId: 'user-null-tz',
        },
      ]

      const nullTzUser = createTestUser({
        id: 'user-null-tz',
        timezone: null,
      })

      const layer = Layer.mergeAll(
        createMockCanopyRepository([]),
        createMockPlantRepository({ plants }),
        createMockCareScheduleRepository({
          schedules: schedulesFromPlants(plants),
          plants,
        }),
        createMockCurrentUser({ id: 'user-null-tz' }),
        createMockUserRepository([...mockUsers, nullTzUser]),
        createMockCareLogRepository([])
      )

      const result = await Effect.runPromise(
        findCareTasks(false).pipe(Effect.provide(layer))
      )

      // Should not throw — falls back to UTC
      const allTasks = [...result.overdue, ...result.today, ...result.upcoming]
      expect(allTasks.length).toBeGreaterThanOrEqual(1)
    })

    it('should include room name and icon when plant has a room', async () => {
      const tomorrow = new Date(REFERENCE_DATE)
      tomorrow.setDate(tomorrow.getDate() + 1)

      const rooms = [
        {
          id: 'room-1',
          name: 'Living Room',
          icon: 'sofa',
          luminosity: 3,
          isOutdoor: false,
        },
      ]

      const plants: TestPlant[] = [
        {
          id: 'plant-with-room',
          name: 'Room Plant',
          description: null,
          imageUrl: null,
          category: 'tropical',
          dateAdded: new Date('2024-01-01'),
          updatedAt: new Date('2024-01-01'),
          humidityRating: Rating.make(3),
          lightingRating: Rating.make(3),
          petToxicityRating: Rating.make(0),
          wateringRating: Rating.make(3),
          health: 'HEALTHY',
          scheduleSpecs: [
            wateringSpec({
              frequencyDays: 7,
              lastCareAt: new Date('2024-01-01'),
              nextCareAt: tomorrow,
            }),
          ],
          remindersEnabled: true,
          isFavorite: false,
          potWidthCm: null,
          potHeightCm: null,
          roomId: 'room-1',
          diedAt: null,
          deathCause: null,
          deathNote: null,
          userId: 'user-1',
          canopyId: null,
          createdByUserId: 'user-1',
        },
      ]

      const layer = Layer.mergeAll(
        createMockCanopyRepository([]),
        createMockPlantRepository({ plants, rooms }),
        createMockCareScheduleRepository({
          schedules: schedulesFromPlants(plants),
          plants,
          rooms: rooms.map((r) => ({
            id: r.id,
            name: r.name,
            icon: r.icon,
          })),
        }),
        createMockCurrentUser({ id: 'user-1' }),
        createMockUserRepository([...mockUsers]),
        createMockCareLogRepository([])
      )

      const result = await Effect.runPromise(
        findCareTasks(false).pipe(Effect.provide(layer))
      )

      const allTasks = [...result.overdue, ...result.today, ...result.upcoming]
      const task = Array.findFirst(
        allTasks,
        (t) => t.plantId === 'plant-with-room'
      )
      expect(task._tag).toBe('Some')
      if (task._tag === 'Some') {
        expect(task.value.roomName).toBe('Living Room')
        expect(task.value.roomIcon).toBe('sofa')
      }
    })
  })

  // These annotations are what let the home calendar render a task in the right
  // day column without doing any timezone math of its own.
  describe('local-day annotations for calendar sync', () => {
    it('returns windowDays spanning today..+CARE_TASK_WINDOW_DAYS in the user timezone', async () => {
      // user-1 is a UTC user; system time is 2025-01-29T14:00:00Z.
      const result = await Effect.runPromise(
        findCareTasks(false).pipe(Effect.provide(createTestLayer()))
      )

      expect(result.windowDays).toHaveLength(CARE_TASK_WINDOW_DAYS + 1)
      expect(result.windowDays[0]).toBe('2025-01-29')
      expect(result.windowDays[CARE_TASK_WINDOW_DAYS]).toBe('2025-02-05')
    })

    it('annotates a task by the plant care timezone, not UTC (the cross-midnight repro)', async () => {
      // System time 2025-01-29T23:30:00Z. In Europe/Paris (UTC+1) that is already
      // 2025-01-30 00:30, so "today" in Paris is Jan 30.
      vi.setSystemTime(new Date('2025-01-29T23:30:00Z'))

      // Due 2025-01-30T23:30Z = 2025-01-31 00:30 Paris. Its UTC calendar day is
      // Jan 30, but its Paris day is Jan 31 — exactly the skew that put a dot in
      // the wrong (or no) column under the old UTC bucketing.
      const crossMidnight = new Date('2025-01-30T23:30:00Z')
      const parisPlants = [
        {
          id: 'plant-paris',
          name: 'Paris Plant',
          description: null,
          imageUrl: null,
          category: 'tropical',
          dateAdded: new Date('2024-01-01'),
          updatedAt: new Date('2024-01-01'),
          humidityRating: Rating.make(3),
          lightingRating: Rating.make(3),
          petToxicityRating: Rating.make(0),
          wateringRating: Rating.make(3),
          health: 'HEALTHY' as const,
          scheduleSpecs: [
            wateringSpec({
              frequencyDays: 7,
              lastCareAt: new Date('2024-01-01'),
              nextCareAt: crossMidnight,
              dueDay: '2025-01-31',
            }),
          ],
          remindersEnabled: true,
          isFavorite: false,
          potWidthCm: null,
          potHeightCm: null,
          roomId: null,
          diedAt: null,
          deathCause: null,
          deathNote: null,
          userId: 'user-paris',
          canopyId: null,
          createdByUserId: 'user-paris',
        },
      ]

      const parisUser = createTestUser({
        id: 'user-paris',
        timezone: ZoneName.make('Europe/Paris'),
      })
      const layer = Layer.mergeAll(
        createMockCanopyRepository([]),
        createMockPlantRepository({ plants: parisPlants }),
        createMockCareScheduleRepository({
          schedules: schedulesFromPlants(parisPlants),
          plants: parisPlants,
          timezones: { 'user-paris': ZoneName.make('Europe/Paris') },
        }),
        createMockCurrentUser({ id: 'user-paris' }),
        createMockUserRepository([...mockUsers, parisUser]),
        createMockCareLogRepository([])
      )

      const result = await Effect.runPromise(
        findCareTasks(false).pipe(Effect.provide(layer))
      )

      // Paris "today" is Jan 30, so the calendar axis starts there.
      expect(result.windowDays[0]).toBe('2025-01-30')

      const task = Array.findFirst(
        result.upcoming,
        (t) => t.plantId === 'plant-paris'
      )
      expect(task._tag).toBe('Some')
      if (task._tag === 'Some') {
        // Paris day Jan 31 = offset 1, NOT its UTC day (Jan 30 / offset 0).
        expect(task.value.localDueDate).toBe('2025-01-31')
        expect(task.value.dueDayOffset).toBe(1)
        // And that day has a column, so the home calendar can render it.
        expect(result.windowDays).toContain('2025-01-31')
      }
    })

    it.each([
      {
        timezone: ZoneName.make('Europe/Paris'),
        clock: '00:30 on the 25-hour day',
        now: '2026-10-24T22:30:00.000Z',
        days: '2026-10-25 2026-10-26 2026-10-27 2026-10-28 2026-10-29 2026-10-30 2026-10-31 2026-11-01',
      },
      {
        timezone: ZoneName.make('Europe/Paris'),
        clock: '23:30 on the eve of the 23-hour day',
        now: '2026-03-28T22:30:00.000Z',
        days: '2026-03-28 2026-03-29 2026-03-30 2026-03-31 2026-04-01 2026-04-02 2026-04-03 2026-04-04',
      },
      {
        timezone: ZoneName.make('America/New_York'),
        clock: '00:30 on the 25-hour day',
        now: '2026-11-01T04:30:00.000Z',
        days: '2026-11-01 2026-11-02 2026-11-03 2026-11-04 2026-11-05 2026-11-06 2026-11-07 2026-11-08',
      },
      {
        timezone: ZoneName.make('America/New_York'),
        clock: '23:30 on the eve of the 23-hour day',
        now: '2026-03-08T04:30:00.000Z',
        days: '2026-03-07 2026-03-08 2026-03-09 2026-03-10 2026-03-11 2026-03-12 2026-03-13 2026-03-14',
      },
      {
        timezone: ZoneName.make('Pacific/Auckland'),
        clock: '00:30 on the 25-hour day',
        now: '2026-04-04T11:30:00.000Z',
        days: '2026-04-05 2026-04-06 2026-04-07 2026-04-08 2026-04-09 2026-04-10 2026-04-11 2026-04-12',
      },
      {
        timezone: ZoneName.make('Pacific/Auckland'),
        clock: '23:30 on the eve of the 23-hour day',
        now: '2026-09-26T11:30:00.000Z',
        days: '2026-09-26 2026-09-27 2026-09-28 2026-09-29 2026-09-30 2026-10-01 2026-10-02 2026-10-03',
      },
      {
        timezone: ZoneName.make('Pacific/Kiritimati'),
        clock: 'the last millisecond before local midnight',
        now: '2026-06-16T09:59:59.999Z',
        days: '2026-06-16 2026-06-17 2026-06-18 2026-06-19 2026-06-20 2026-06-21 2026-06-22 2026-06-23',
      },
      {
        timezone: ZoneName.make('Pacific/Kiritimati'),
        clock: 'local midnight',
        now: '2026-06-16T10:00:00.000Z',
        days: '2026-06-17 2026-06-18 2026-06-19 2026-06-20 2026-06-21 2026-06-22 2026-06-23 2026-06-24',
      },
      {
        timezone: ZoneName.make('Pacific/Kiritimati'),
        clock: 'the last millisecond before UTC midnight',
        now: '2026-06-15T23:59:59.999Z',
        days: '2026-06-16 2026-06-17 2026-06-18 2026-06-19 2026-06-20 2026-06-21 2026-06-22 2026-06-23',
      },
      {
        timezone: ZoneName.make('Pacific/Pago_Pago'),
        clock: 'the last millisecond before local midnight',
        now: '2026-06-16T10:59:59.999Z',
        days: '2026-06-15 2026-06-16 2026-06-17 2026-06-18 2026-06-19 2026-06-20 2026-06-21 2026-06-22',
      },
      {
        timezone: ZoneName.make('Pacific/Pago_Pago'),
        clock: 'local midnight',
        now: '2026-06-16T11:00:00.000Z',
        days: '2026-06-16 2026-06-17 2026-06-18 2026-06-19 2026-06-20 2026-06-21 2026-06-22 2026-06-23',
      },
      {
        timezone: ZoneName.make('Pacific/Pago_Pago'),
        clock: 'UTC midnight',
        now: '2026-06-16T00:00:00.000Z',
        days: '2026-06-15 2026-06-16 2026-06-17 2026-06-18 2026-06-19 2026-06-20 2026-06-21 2026-06-22',
      },
    ])(
      'lists eight consecutive calendar days in $timezone at $clock',
      async ({ timezone, now, days }) => {
        vi.setSystemTime(new Date(now))
        const viewer = createTestUser({ id: 'user-zoned', timezone })
        const layer = Layer.mergeAll(
          createMockCanopyRepository([]),
          createMockPlantRepository({ plants: [] }),
          createMockCareScheduleRepository({ schedules: [], plants: [] }),
          createMockCurrentUser({ id: 'user-zoned' }),
          createMockUserRepository([viewer]),
          createMockCareLogRepository([])
        )

        const result = await Effect.runPromise(
          findCareTasks(false).pipe(Effect.provide(layer))
        )

        expect(Array.join(result.windowDays, ' ')).toBe(days)
      }
    )
  })
  describe('Canopy plants', () => {
    const canopyLayer = (
      includeMute: boolean,
      plants = createMockPlantsForCareTasks(REFERENCE_DATE)
    ) => {
      const yesterday = new Date(REFERENCE_DATE)
      yesterday.setDate(yesterday.getDate() - 1)
      const shared: TestPlant[] = [
        {
          ...plants[0]!,
          id: 'canopy-plant',
          name: 'Shared Fern',
          userId: null,
          canopyId: mockCanopyId,
          scheduleSpecs: [wateringSpec({ nextCareAt: yesterday })],
        },
        {
          ...plants[0]!,
          id: 'muted-plant',
          name: 'Muted Cactus',
          userId: null,
          canopyId: mockCanopyId,
          scheduleSpecs: [wateringSpec({ nextCareAt: yesterday })],
        },
      ]
      const all = [...plants, ...shared]
      const memberships = [createTestMembership({ userId: 'user-1' })]
      const mutes = includeMute
        ? [{ userId: 'user-1', plantId: 'muted-plant' }]
        : []
      return Layer.mergeAll(
        createMockCanopyRepository(memberships),
        createMockCareLogRepository([]),
        createMockPlantRepository({ plants: all, memberships }),
        createMockCareScheduleRepository({
          schedules: schedulesFromPlants(all),
          plants: all,
          memberships,
          mutes,
        }),
        createMockCurrentUser({ id: 'user-1' }),
        createMockUserRepository([...mockUsers])
      )
    }

    const plantIdsOf = (result: {
      overdue: ReadonlyArray<{ plantId: string }>
      today: ReadonlyArray<{ plantId: string }>
      upcoming: ReadonlyArray<{ plantId: string }>
    }) =>
      Array.map(
        [...result.overdue, ...result.today, ...result.upcoming],
        (t) => t.plantId
      )

    it('leaves Canopy plants out unless includeCanopy is set', async () => {
      const result = await Effect.runPromise(
        findCareTasks(false).pipe(Effect.provide(canopyLayer(true)))
      )
      const ids = plantIdsOf(result)
      expect(ids).not.toContain('canopy-plant')
      expect(ids).not.toContain('muted-plant')
      expect(ids).toContain('plant-1')
    })
  })
})
