import { CarePlant, GetPlantDetails } from '@lily/mcp/tools/definitions'
import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

const traversalIds = ['../canopies/me/leave#', 'plant-1', '1/../../x', '']

describe('plantId tool parameter', () => {
  it.each(traversalIds)('care_plant rejects %j', async (id) => {
    const result = await Effect.runPromise(
      Schema.decodeEffect(CarePlant.parametersSchema)({
        plantId: id,
        type: 'watering',
      }).pipe(Effect.flip)
    )
    expect(result).toBeDefined()
  })

  it.each(traversalIds)('get_plant_details rejects %j', async (id) => {
    const result = await Effect.runPromise(
      Schema.decodeEffect(GetPlantDetails.parametersSchema)({
        plantId: id,
      }).pipe(Effect.flip)
    )
    expect(result).toBeDefined()
  })
})
