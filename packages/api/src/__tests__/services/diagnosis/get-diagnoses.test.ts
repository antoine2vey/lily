import { mockDiagnoses } from '@lily/api/__tests__/fixtures/diagnoses'
import { createMockDiagnosisRepository } from '@lily/api/__tests__/mocks/diagnosis.repository'
import { createMockGCSService } from '@lily/api/__tests__/mocks/gcs.service'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { getDiagnoses } from '@lily/api/services/diagnosis/endpoints/get-diagnoses'
import { KnowledgeView } from '@lily/api/services/plants/helpers/plant-access'
import { Array, Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

describe('getDiagnoses', () => {
  const createTestLayer = () =>
    Layer.mergeAll(
      createMockDiagnosisRepository(mockDiagnoses),
      createMockGCSService(),
      createMockCurrentUser({ id: 'user-1' })
    )
  const own = KnowledgeView.Personal({ viewerId: 'user-1' })
  const household = KnowledgeView.Household({ viewerId: 'user-1' })

  it('hides the chat link of another member’s diagnosis', async () => {
    const linked = Array.map(mockDiagnoses, (d) => ({
      ...d,
      chatMessageId: `msg-${d.id}`,
    }))
    const read = (view: KnowledgeView) =>
      Effect.runPromise(
        getDiagnoses({ plantId: 'plant-3', view }).pipe(
          Effect.provide(
            Layer.mergeAll(
              createMockDiagnosisRepository(linked),
              createMockGCSService(),
              createMockCurrentUser({ id: view.viewerId })
            )
          )
        )
      )

    const asMember = await read(household)
    const asAuthor = await read(KnowledgeView.Personal({ viewerId: 'user-2' }))

    expect(Array.map(asMember.items, (d) => d.chatMessageId)).toEqual([
      undefined,
    ])
    expect(Array.map(asAuthor.items, (d) => d.chatMessageId)).toEqual([
      'msg-diagnosis-4',
    ])
  })

  it('should respect page and limit parameters', async () => {
    const result = await Effect.runPromise(
      getDiagnoses({ plantId: 'plant-1', view: own, page: 1, limit: 1 }).pipe(
        Effect.provide(createTestLayer())
      )
    )

    expect(result.items.length).toBe(1)
    expect(result.total).toBe(2)
    expect(result.hasMore).toBe(true)
    expect(result.page).toBe(1)
    expect(result.limit).toBe(1)
  })
})
