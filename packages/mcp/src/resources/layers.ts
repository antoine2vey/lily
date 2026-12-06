import { ApiClient, publicApiFailure } from '@lily/mcp/api-client'
import { Target } from '@lily/mcp/auth/challenge'
import { provideAuth } from '@lily/mcp/auth/resolve-user'
import {
  readCareScheduleResource,
  readPlantResource,
} from '@lily/mcp/resources'
import { RESOURCE_SCOPES } from '@lily/mcp/resources/scopes'
import { PlantId } from '@lily/mcp/tools/definitions'
import { Effect } from 'effect'
import { McpSchema, McpServer } from 'effect/ai'

const plantIdParam = McpSchema.param('plantId', PlantId)

const CARE_SCHEDULE_URI = 'care-schedule://today'

/**
 * The plant resource requires bearer auth and fetches plant details
 * from the API. CurrentJwt is provided via provideAuth.
 */
const authedPlantContent = (uri: string, plantId: string) =>
  Effect.gen(function* () {
    const apiClient = yield* ApiClient
    const plant = yield* apiClient.getPlant(plantId)
    return yield* readPlantResource(plant)
  }).pipe(
    provideAuth(Target.Resource({ uri, scope: RESOURCE_SCOPES['plant:'] })),
    Effect.catchTags({
      OAuthError: (err) =>
        Effect.succeed(JSON.stringify({ error: err.error_description })),
      ExternalServiceError: (err) =>
        Effect.succeed(JSON.stringify({ error: publicApiFailure(err) })),
    })
  )

export const PlantResourceLayer = McpServer.resource`plant://${plantIdParam}`({
  name: 'Plant Details',
  description: 'Full plant details as JSON',
  mimeType: 'application/json',
  content: Effect.fn(function* (uri, plantId) {
    return yield* authedPlantContent(uri, plantId)
  }),
})

/**
 * The care schedule resource wraps readCareScheduleResource() with bearer
 * auth resolution. CurrentJwt is provided via provideAuth.
 */
const authedCareScheduleContent = readCareScheduleResource().pipe(
  provideAuth(
    Target.Resource({
      uri: CARE_SCHEDULE_URI,
      scope: RESOURCE_SCOPES['care-schedule:'],
    })
  ),
  Effect.catchTags({
    OAuthError: (err) =>
      Effect.succeed(JSON.stringify({ error: err.error_description })),
    ExternalServiceError: (err) =>
      Effect.succeed(JSON.stringify({ error: publicApiFailure(err) })),
  })
)

export const CareScheduleResourceLayer = McpServer.resource({
  uri: CARE_SCHEDULE_URI,
  name: "Today's Care Schedule",
  description: "Today's care schedule as JSON",
  mimeType: 'application/json',
  content: authedCareScheduleContent,
})
