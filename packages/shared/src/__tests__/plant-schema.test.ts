import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  AIIdentifyResponse,
  CareMultiplePlantsRequest,
  Plant,
  PlantDetail,
} from '../domains/plant/schema'

// Test fixtures - use ISO strings for dates as that's what the schema expects for decoding
const validPlant = {
  id: 'plant-123',
  name: 'Monstera',
  description: 'A beautiful plant',
  imageUrl: 'https://example.com/image.jpg',
  category: 'Tropical',
  dateAdded: '2024-01-01T00:00:00.000Z',
  updatedAt: '2024-01-15T00:00:00.000Z',
  humidityRating: 3,
  lightingRating: 2,
  petToxicityRating: 4,
  wateringRating: 3,
  health: 'HEALTHY' as const,
  remindersEnabled: true,
  isFavorite: false,
  userId: 'user-456',
  potWidthCm: null,
  potHeightCm: null,
  roomId: null,
  room: null,
  diedAt: null,
  deathCause: null,
  deathNote: null,
  schedules: [
    {
      careType: 'watering' as const,
      frequencyDays: 7,
      lastCareAt: '2024-01-10T00:00:00.000Z',
      lastCareDay: '2024-01-10',
      nextCareAt: '2024-01-17T00:00:00.000Z',
      dueDay: '2024-01-17',
      status: { _tag: 'Upcoming' as const, inDays: 2 },
    },
    {
      careType: 'fertilization' as const,
      frequencyDays: 30,
      lastCareAt: '2024-01-01T00:00:00.000Z',
      lastCareDay: '2024-01-01',
      nextCareAt: '2024-01-31T00:00:00.000Z',
      dueDay: '2024-01-31',
      status: { _tag: 'Upcoming' as const, inDays: 16 },
    },
  ],
  careTimezone: 'UTC',
  today: '2024-01-15',
}

describe('Plant Schemas', () => {
  describe('Plant', () => {
    it('decodes each ownership, with its canopy only when owned by a Canopy', () => {
      const canopy = { id: 'canopy-1', name: 'Home' }

      expect(
        Schema.decodeSync(Plant)({ ...validPlant, ownership: 'owned' })
      ).not.toHaveProperty('canopy')
      expect(
        Schema.decodeSync(Plant)({ ...validPlant, ownership: 'caretaking' })
      ).not.toHaveProperty('canopy')
      expect(
        Schema.decodeSync(Plant)({ ...validPlant, ownership: 'canopy', canopy })
          .canopy
      ).toEqual(canopy)
    })

    it('rejects a Canopy plant without its canopy', () => {
      expect(() =>
        Schema.decodeSync(Plant)({ ...validPlant, ownership: 'canopy' })
      ).toThrow('a canopy plant carries its canopy')
      expect(() =>
        Schema.decodeSync(PlantDetail)({
          ...validPlant,
          ownership: 'canopy',
          photos: [],
        })
      ).toThrow('a canopy plant carries its canopy')
    })

    it('rejects a canopy on a plant that is not owned by a Canopy', () => {
      expect(() =>
        Schema.decodeSync(Plant)({
          ...validPlant,
          ownership: 'owned',
          canopy: { id: 'canopy-1', name: 'Home' },
        })
      ).toThrow('a canopy plant carries its canopy')
    })
  })

  describe('AIIdentifyResponse', () => {
    const identifiedMonstera = {
      name: 'Monstera obliqua',
      family: 'Araceae',
      confidence: 0.9,
      alternatives: [],
      wateringFrequencyDays: 7,
      luxNeeded: 2000,
      humidityRating: 5,
      petToxicityRating: 3,
      fertilizationFrequencyDays: 30,
      mistingFrequencyDays: 2,
      repottingFrequencyDays: 365,
      category: 'Tropical',
      description: 'A collector aroid with more hole than leaf',
      wateringTips: 'Keep evenly moist.',
      potSizeCm: 15,
      potSize: 'S',
      imageUrl: 'https://example.com/identified.jpg',
    }

    it('should read a response without the rarity answer as not rare', () => {
      const result = Schema.decodeSync(AIIdentifyResponse)(identifiedMonstera)

      expect(result.isRareHouseplant).toBe(false)
    })
  })

  describe('CareMultiplePlantsRequest', () => {
    const first = '0b9d3f6e-4c1a-4e7b-9a52-6f1d2c3b4a59'

    it('should decode a mixed-case plant id to lowercase', () => {
      const result = Schema.decodeSync(CareMultiplePlantsRequest)({
        plantIds: ['0B9D3F6E-4c1a-4E7B-9a52-6F1D2C3B4A59'],
        careType: 'watering',
      })

      expect(result.plantIds).toEqual([first])
    })

    it('should reject a plant id that is not a GUID', () => {
      expect(() =>
        Schema.decodeSync(CareMultiplePlantsRequest)({
          plantIds: [first, 'plant-1'],
          careType: 'watering',
        })
      ).toThrow()
    })

    it('should send a plant id as the caller wrote it', () => {
      const request = {
        plantIds: ['0B9D3F6E-4C1A-4E7B-9A52-6F1D2C3B4A59'],
        careType: 'watering' as const,
      }

      expect(Schema.encodeSync(CareMultiplePlantsRequest)(request)).toEqual(
        request
      )
    })
  })
})
