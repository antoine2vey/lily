import { type ApiAccess, clientFor } from '@lily/mcp/api-access'
import {
  ApiClient,
  type CurrentJwt,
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
import type { ApiResourceName } from '@lily/shared/auth/tool-access'
import { Effect, Schema } from 'effect'
import { McpSchema } from 'effect/ai'

const decodePlantId = Schema.decodeUnknownEffect(PlantId)

/**
 * Runs a resource read on the client narrowed to its `RESOURCE_ACCESS`
 * entry, for a connection that may read the resource.
 */
const authorizedRead =
  <N extends ApiResourceName>(name: N) =>
  <A, E>(read: Effect.Effect<A, E, ApiAccess<N> | CurrentJwt>) =>
    read.pipe(
      Effect.provideServiceEffect(clientFor(name), ApiClient),
      provideAuth(resourceTarget(name))
    )

const authedPlantContent = (plantId: string) =>
  Effect.gen(function* () {
    const apiClient = yield* clientFor('plant')
    const plant = yield* apiClient.getPlant(plantId)
    return yield* readPlantResource(plant)
  }).pipe(
    authorizedRead('plant'),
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
  authorizedRead('care-schedule'),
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
