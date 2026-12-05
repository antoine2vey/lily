import { ApiClient, publicApiFailure } from '@lily/mcp/api-client'
import { provideAuth } from '@lily/mcp/auth/resolve-user'
import type { Scope } from '@lily/mcp/auth/scopes'
import {
  readCareScheduleResource,
  readPlantResource,
} from '@lily/mcp/resources'
import { PlantId } from '@lily/mcp/tools/definitions'
import { Effect } from 'effect'
import { McpSchema, McpServer } from 'effect/ai'

const plantIdParam = McpSchema.param('plantId', PlantId)

/** The scope a connection needs to read the plant and care schedule resources. */
export const RESOURCE_SCOPE: Scope = 'plants:read'

/**
 * The plant resource requires bearer auth and fetches plant details
 * from the API. CurrentJwt is provided via provideAuth.
 */
const authedPlantContent = (plantId: string) =>
  Effect.gen(function* () {
    const apiClient = yield* ApiClient
    const plant = yield* apiClient.getPlant(plantId)
    return yield* readPlantResource(plant)
  }).pipe(
    provideAuth(RESOURCE_SCOPE),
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
  content: Effect.fn(function* (_uri, plantId) {
    return yield* authedPlantContent(plantId)
  }),
})

/**
 * The care schedule resource wraps readCareScheduleResource() with bearer
 * auth resolution. CurrentJwt is provided via provideAuth.
 */
const authedCareScheduleContent = readCareScheduleResource().pipe(
  provideAuth(RESOURCE_SCOPE),
  Effect.catchTags({
    OAuthError: (err) =>
      Effect.succeed(JSON.stringify({ error: err.error_description })),
    ExternalServiceError: (err) =>
      Effect.succeed(JSON.stringify({ error: publicApiFailure(err) })),
  })
)

export const CareScheduleResourceLayer = McpServer.resource({
  uri: 'care-schedule://today',
  name: "Today's Care Schedule",
  description: "Today's care schedule as JSON",
  mimeType: 'application/json',
  content: authedCareScheduleContent,
})
