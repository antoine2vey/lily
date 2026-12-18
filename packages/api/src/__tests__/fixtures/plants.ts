import type { plants } from '@lily/db/schema'
import { CareDay, type CareType, Rating, ZoneName } from '@lily/shared'
import { mintStoredRef } from '@lily/shared/services/file/stored-ref-mint'

export type PlantRecord = typeof plants.$inferSelect

export interface ScheduleSpec {
  careType: CareType
  frequencyDays: number
  lastCareAt: Date | null
  nextCareAt: Date
  dueDay?: string
}

export const NOT_DUE_YET = new Date('2099-01-01T00:00:00.000Z')

// Extended type for test fixtures — includes scheduleSpecs that
// schedulesFromPlants uses to derive CareScheduleRow entries.
export interface TestPlant extends PlantRecord {
  scheduleSpecs: ScheduleSpec[]
}

export const wateringSpec = (
  overrides: Partial<Omit<ScheduleSpec, 'careType'>> = {}
): ScheduleSpec => ({
  careType: 'watering',
  frequencyDays: 7,
  lastCareAt: null,
  nextCareAt: NOT_DUE_YET,
  ...overrides,
})

export const fertilizationSpec = (
  overrides: Partial<Omit<ScheduleSpec, 'careType'>> = {}
): ScheduleSpec => ({
  careType: 'fertilization',
  frequencyDays: 30,
  lastCareAt: null,
  nextCareAt: NOT_DUE_YET,
  ...overrides,
})

export const mockPlants: TestPlant[] = [
  {
    id: 'plant-1',
    name: 'Monstera Deliciosa',
    description: 'A beautiful tropical plant',
    imageUrl: null,
    category: 'tropical',
    dateAdded: new Date('2024-01-01'),
    updatedAt: new Date('2024-01-01'),
    humidityRating: Rating.make(70),
    lightingRating: Rating.make(50),
    petToxicityRating: Rating.make(30),
    wateringRating: Rating.make(50),
    health: 'HEALTHY',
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
    scheduleSpecs: [
      wateringSpec({
        frequencyDays: 7,
        lastCareAt: new Date('2024-01-10'),
        nextCareAt: new Date('2024-01-17'),
      }),
      fertilizationSpec({
        frequencyDays: 30,
        lastCareAt: new Date('2024-01-01'),
        nextCareAt: new Date('2024-01-31'),
      }),
    ],
  },
  {
    id: 'plant-2',
    name: 'Snake Plant',
    description: 'Low maintenance indoor plant',
    imageUrl: mintStoredRef('https://example.com/snake-plant.jpg'),
    category: 'succulent',
    dateAdded: new Date('2024-01-02'),
    updatedAt: new Date('2024-01-02'),
    humidityRating: Rating.make(30),
    lightingRating: Rating.make(30),
    petToxicityRating: Rating.make(50),
    wateringRating: Rating.make(10),
    health: 'THRIVING',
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
    scheduleSpecs: [wateringSpec({ frequencyDays: 14 })],
  },
  {
    id: 'plant-3',
    name: 'Fiddle Leaf Fig',
    description: null,
    imageUrl: null,
    category: 'tropical',
    dateAdded: new Date('2024-01-03'),
    updatedAt: new Date('2024-01-03'),
    humidityRating: Rating.make(70),
    lightingRating: Rating.make(70),
    petToxicityRating: Rating.make(30),
    wateringRating: Rating.make(70),
    health: 'HEALTHY',
    remindersEnabled: false,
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
    scheduleSpecs: [
      wateringSpec({
        frequencyDays: 10,
        lastCareAt: new Date('2024-01-01'),
        nextCareAt: new Date('2024-01-11'),
      }),
      fertilizationSpec({ frequencyDays: 14 }),
    ],
  },
]

export const createTestPlant = (
  overrides: Partial<TestPlant> = {}
): TestPlant => ({
  id: `plant-${crypto.randomUUID()}`,
  name: 'Test Plant',
  description: null,
  imageUrl: null,
  category: null,
  dateAdded: new Date(),
  updatedAt: new Date(),
  humidityRating: Rating.make(50),
  lightingRating: Rating.make(50),
  petToxicityRating: Rating.make(0),
  wateringRating: Rating.make(50),
  health: 'HEALTHY',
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
  scheduleSpecs: [wateringSpec()],
  ...overrides,
})

/** The care fields of a `PlantWithRoom` that has no schedules. */
export const noCare = {
  schedules: [],
  careTimezone: ZoneName.make('UTC'),
  today: CareDay.make('2026-01-01'),
}
