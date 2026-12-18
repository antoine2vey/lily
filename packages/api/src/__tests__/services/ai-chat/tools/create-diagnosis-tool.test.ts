import { createTestCarePlant } from '@lily/api/__tests__/fixtures/care-plants'
import { chatPermit, createInMemoryCare } from '@lily/api/__tests__/mocks/care'
import { createCarePlanRows } from '@lily/api/__tests__/mocks/care-plan.repository'
import { createMockDiagnosisRepository } from '@lily/api/__tests__/mocks/diagnosis.repository'
import { ownedConversationId } from '@lily/api/__tests__/mocks/permits'
import { createMockRagService } from '@lily/api/__tests__/mocks/rag.service'
import { DiagnosisRepository } from '@lily/api/repositories/diagnosis.repository'
import { createDiagnosisTool } from '@lily/api/services/ai-chat/tools/create-diagnosis'
import { ZoneName } from '@lily/shared'
import { mintStoredRef } from '@lily/shared/services/file/stored-ref-mint'
import type { ToolExecutionOptions } from 'ai'
import { Effect, Layer, ManagedRuntime, Option } from 'effect'
import { describe, expect, it } from 'vitest'

const stubToolOptions: ToolExecutionOptions<{}> = {
  toolCallId: 'test-call',
  messages: [],
  context: {},
}

const runtimeOver = (plant = createTestCarePlant('plant-1')) => {
  const plans = createCarePlanRows()
  return ManagedRuntime.make(
    Layer.mergeAll(
      createInMemoryCare([plant], { plans }).layer,
      plans.layer,
      createMockDiagnosisRepository([]),
      createMockRagService()
    )
  )
}

const diagnosesOf = (plantId: string) =>
  Effect.flatMap(DiagnosisRepository, (repo) =>
    repo.findByPlantId({ plantId, author: Option.none() })
  ).pipe(Effect.map(({ items }) => items))

const baseParams = {
  diseaseName: 'Root rot',
  severity: 'HIGH' as const,
  confidence: 85,
  symptoms: ['Yellow leaves', 'Mushy roots'],
  treatmentSteps: [
    { title: 'Remove affected roots', careType: 'none' as const },
    {
      title: 'Repot in fresh soil',
      careType: 'repotting' as const,
      dueInDays: 0,
    },
  ],
}

describe('createDiagnosisTool', () => {
  it('creates diagnosis with all fields including optional ones', async () => {
    const managedRuntime = runtimeOver()
    const diagTool = createDiagnosisTool({
      timezone: ZoneName.make('UTC'),
      runtime: await managedRuntime.context(),
      userId: 'user-1',
      permit: chatPermit('plant-1'),
      plantName: 'Monstera',
      image: {
        key: mintStoredRef('uploads/photo.jpg'),
        conversationId: ownedConversationId('conversation-1'),
      },
    })

    const result = (await diagTool.execute!(
      {
        ...baseParams,
        preventionTips: ['Avoid overwatering', 'Ensure good drainage'],
      },
      stubToolOptions
    )) as { diagnosisId: string; carePlanId: string }

    expect(await managedRuntime.runPromise(diagnosesOf('plant-1'))).toEqual([
      expect.objectContaining({
        id: result.diagnosisId,
        userId: 'user-1',
        preventionTips: ['Avoid overwatering', 'Ensure good drainage'],
        imageUrl: 'uploads/photo.jpg',
        treatmentSteps: ['Remove affected roots', 'Repot in fresh soil'],
      }),
    ])
    await managedRuntime.dispose()
  })
})
