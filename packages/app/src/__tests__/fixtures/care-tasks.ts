import type { CareTask, CareTasksResponse } from '@lily/shared'
import { Rating } from '@lily/shared'
import type { Plant } from '@lily/shared/plant'
import { careToday, makeSchedules } from '@/__tests__/fixtures/plants'

const now = new Date()

const yesterday = new Date(now)
yesterday.setDate(yesterday.getDate() - 1)

const today = new Date(now)
today.setHours(12, 0, 0, 0)

const tomorrow = new Date(now)
tomorrow.setDate(tomorrow.getDate() + 1)

const inThreeDays = new Date(now)
inThreeDays.setDate(inThreeDays.getDate() + 3)

const nextWeek = new Date(now)
nextWeek.setDate(nextWeek.getDate() + 10)

export const mockPlantsNoCare: Plant[] = [
  {
    id: 'plant-no-care-1',
    name: 'No Care Plant',
    description: 'No pending care',
    imageUrl: null,
    category: 'tropical',
    dateAdded: new Date('2024-01-01'),
    updatedAt: new Date('2024-01-01'),
    humidityRating: Rating.make(3),
    lightingRating: Rating.make(3),
    petToxicityRating: Rating.make(0),
    wateringRating: Rating.make(3),
    health: 'HEALTHY',
    remindersEnabled: true,
    isFavorite: false,
    userId: 'user-1',
    potWidthCm: null,
    potHeightCm: null,
    roomId: null,
    diedAt: null,
    deathCause: null,
    deathNote: null,
    room: null,
    ownership: 'owned' as const,
    ownerName: null,
    ...careToday,
    schedules: makeSchedules({
      wateringFrequencyDays: 7,
      lastWateredAt: new Date('2024-01-01'),
      nextWateringAt: nextWeek,
      fertilizationFrequencyDays: null,
      lastFertilizedAt: null,
      nextFertilizationAt: null,
    }),
  },
]

export const mockCareTask = (
  id: string,
  overrides: Partial<CareTask> = {}
): CareTask => ({
  id,
  plantId: `plant-${id}`,
  plantName: `Plant ${id}`,
  plantImageUrl: null,
  roomName: null,
  roomIcon: null,
  type: 'watering',
  dueDate: new Date('2025-01-01T00:00:00Z'),
  dueDayOffset: 0,
  localDueDate: '2025-01-01',
  completed: false,
  ...overrides,
})

export const mockCareTasksResponse = (
  lists: Partial<CareTasksResponse>
): CareTasksResponse => ({
  overdue: [],
  today: [],
  upcoming: [],
  completedToday: 0,
  windowDays: [],
  ...lists,
})
