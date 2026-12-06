import {
  ApiClient,
  PLANT_NOT_FOUND,
  publicApiFailure,
} from '@lily/mcp/api-client'
import { resourceTarget } from '@lily/mcp/auth/challenge'
import { provideAuth } from '@lily/mcp/auth/resolve-user'
import {
  readCareScheduleResource,
  readPlantResource,
} from '@lily/mcp/resources'
import { fixedResource, templateResource } from '@lily/mcp/resources/registry'
import { PlantId } from '@lily/mcp/tools/definitions'
import { Effect, Schema } from 'effect'
import { McpSchema } from 'effect/ai'

const decodePlantId = Schema.decodeUnknownEffect(PlantId)

const authedPlantContent = (plantId: string) =>
  Effect.gen(function* () {
    const apiClient = yield* ApiClient
    const plant = yield* apiClient.getPlant(plantId)
    return yield* readPlantResource(plant)
  }).pipe(
    provideAuth(resourceTarget('plant')),
    Effect.catchTags({
      OAuthError: (err) =>
        Effect.succeed(JSON.stringify({ error: err.error_description })),
      ExternalServiceError: (err) =>
        Effect.succeed(
          JSON.stringify({ error: publicApiFailure(err, PLANT_NOT_FOUND) })
        ),
    })
  )

export const PlantResourceLayer = templateResource('plant', {
  name: 'Plant Details',
  description: 'Full plant details as JSON',
  mimeType: 'application/json',
  content: ({ plantId }) =>
    decodePlantId(plantId).pipe(
      Effect.mapError(
        (error) => new McpSchema.InvalidParams({ message: error.message })
      ),
      Effect.flatMap(authedPlantContent)
    ),
})

const authedCareScheduleContent = readCareScheduleResource().pipe(
  provideAuth(resourceTarget('care-schedule')),
  Effect.catchTags({
    OAuthError: (err) =>
      Effect.succeed(JSON.stringify({ error: err.error_description })),
    ExternalServiceError: (err) =>
      Effect.succeed(
        JSON.stringify({
          error: publicApiFailure(err, 'Lily could not find your care tasks.'),
        })
      ),
  })
)

export const CareScheduleResourceLayer = fixedResource('care-schedule', {
  name: "Today's Care Schedule",
  description: "Today's care schedule as JSON",
  mimeType: 'application/json',
  content: authedCareScheduleContent,
})
