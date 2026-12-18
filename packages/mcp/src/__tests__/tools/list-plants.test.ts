import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import {
  canopyPlant,
  careToday,
  delegatedPlant,
} from '@lily/mcp/__tests__/mocks/plant'
import { CurrentJwt } from '@lily/mcp/api-client'
import { listPlantsEffect } from '@lily/mcp/tools/list-plants'
import { Rating } from '@lily/shared'
import type { Plant } from '@lily/shared/plant'
import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

const JWT = 'test-jwt'
const JwtLayer = Layer.succeed(CurrentJwt, JWT)

const mockPlant: Plant = {
  id: 'plant-1',
  name: 'Monstera',
  description: 'A tropical plant',
  imageUrl: 'https://example.com/monstera.jpg',
  category: 'tropical',
  dateAdded: new Date('2024-01-01'),
  updatedAt: new Date('2024-01-01'),
  humidityRating: Rating.make(4),
  lightingRating: Rating.make(3),
  petToxicityRating: Rating.make(2),
  wateringRating: Rating.make(3),
  health: 'HEALTHY',
  remindersEnabled: true,
  isFavorite: false,
  userId: 'user-1',
  roomId: null,
  diedAt: null,
  deathCause: null,
  deathNote: null,
  potWidthCm: null,
  potHeightCm: null,
  room: null,
  ownership: 'owned',
  ownerName: null,
  ...careToday,
  schedules: [],
}

describe('listPlants MCP tool', () => {
  it('should return friendly message when no plants', async () => {
    const layer = createMockApiClient()

    const result = await Effect.runPromise(
      listPlantsEffect({ filter: 'all' }).pipe(
        Effect.provide(Layer.merge(layer, JwtLayer))
      )
    )

    expect(result.text).toContain('no plants yet')
  })

  it('marks Canopy and delegated plants with whose they are', async () => {
    const layer = createMockApiClient({
      listPlants: () =>
        Effect.succeed({
          items: [mockPlant, canopyPlant, delegatedPlant],
          hasMore: false,
          total: 3,
          page: 1,
          limit: 100,
        }),
    })

    const result = await Effect.runPromise(
      listPlantsEffect({}).pipe(Effect.provide(Layer.merge(layer, JwtLayer)))
    )

    expect(result.text).toContain(
      '- **Shared Fern** [Healthy] | Canopy: Maple House (ID: plant-canopy)'
    )
    expect(result.text).toContain(
      '| Caretaking for `Alex` (ID: plant-delegated)'
    )
    expect(result.text).toContain('- **Monstera** [Healthy] (ID: plant-1)')
    expect(
      result.plants.map((plant) => [plant.ownership, plant.ownershipLabel])
    ).toEqual([
      ['owned', null],
      ['canopy', 'Canopy: Maple House'],
      ['caretaking', 'Caretaking for Alex'],
    ])
  })
  it('quotes the owner username in the text and keeps it plain in the structured data', async () => {
    const layer = createMockApiClient({
      listPlants: () =>
        Effect.succeed({
          items: [{ ...delegatedPlant, ownerName: 'fern_lover' }],
          hasMore: false,
          total: 1,
          page: 1,
          limit: 100,
        }),
    })

    const result = await Effect.runPromise(
      listPlantsEffect({}).pipe(Effect.provide(Layer.merge(layer, JwtLayer)))
    )

    expect(result.text).toContain(
      '| Caretaking for `fern_lover` (ID: plant-delegated)'
    )
    expect(result.plants.map((plant) => plant.ownershipLabel)).toEqual([
      'Caretaking for fern_lover',
    ])
  })
})
