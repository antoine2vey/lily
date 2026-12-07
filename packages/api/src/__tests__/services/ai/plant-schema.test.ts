import { detectSchema, plantSchema } from '@lily/api/services/ai/plant-schema'
import { generateText, Output } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { describe, expect, it } from 'vitest'

describe('AI output schema rarity answer', () => {
  const modelOutput = {
    name: 'Pothos',
    family: 'Araceae',
    confidence: 0.92,
    alternatives: [],
    wateringFrequencyDays: 7,
    luxNeeded: 1000,
    humidityRating: 3,
    petToxicityRating: 3,
    fertilizationFrequencyDays: 30,
    mistingFrequencyDays: null,
    repottingFrequencyDays: 365,
    category: 'Tropical',
    description: 'A trailing vine',
    wateringTips: 'Water when the top soil is dry.',
    potSizeCm: 15,
    potSize: 'S',
    isRareHouseplant: false,
  }

  it('should parse the boolean from the model', () => {
    expect(plantSchema.parse(modelOutput).isRareHouseplant).toBe(false)
    expect(
      plantSchema.parse({ ...modelOutput, isRareHouseplant: true })
        .isRareHouseplant
    ).toBe(true)
  })

  it('should require the answer on every identify schema', () => {
    const { isRareHouseplant: _, ...withoutAnswer } = modelOutput

    expect(plantSchema.safeParse(withoutAnswer).success).toBe(false)
    expect(detectSchema.shape.isRareHouseplant).toBeDefined()
  })
})

describe('AI output schema care intervals', () => {
  const INTERVALS = [
    'wateringFrequencyDays',
    'fertilizationFrequencyDays',
    'mistingFrequencyDays',
    'repottingFrequencyDays',
  ] as const

  const schemaSentFor = async (schema: typeof plantSchema) => {
    let sent: unknown
    await generateText({
      model: new MockLanguageModelV4({
        doGenerate: async ({ responseFormat }) => {
          sent = responseFormat
          throw new Error('only the request matters')
        },
      }),
      prompt: 'Identify this plant',
      output: Output.object({ schema }),
    }).catch(() => undefined)
    return sent
  }

  it.each([
    ['identify and card scan', plantSchema],
    ['detect', detectSchema],
  ] as const)(
    'asks the model on %s for at most 1095 days of every care',
    async (_, schema) => {
      const sent = await schemaSentFor(schema)

      expect(sent).toMatchObject({
        type: 'json',
        schema: {
          properties: Object.fromEntries(
            INTERVALS.map((field) => [
              field,
              { anyOf: [{ type: 'number', maximum: 1095 }, { type: 'null' }] },
            ])
          ),
        },
      })
    }
  )
})
