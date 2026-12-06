import type { CareType, LanguageCode } from '@lily/shared'
import {
  API_PREFIX,
  CareTasksResponse,
  CatalogPlantListResponse,
  ExternalServiceError,
  RoomListWithCountsResponse,
  SubscriptionInfo,
  VacationState,
} from '@lily/shared'
import {
  AuthResponse,
  RefreshTokenResponse,
  type Scope,
  UserProfile,
} from '@lily/shared/auth'
import {
  CareLogsListResponse,
  RecentActivitiesListResponse,
} from '@lily/shared/care-log'
import {
  type EnhancedPlantCreateRequest,
  Plant,
  PlantDetail,
  PlantsListResponse,
} from '@lily/shared/plant'
import { UserSettings } from '@lily/shared/user'
import {
  type Array,
  Config,
  Context,
  Duration,
  Effect,
  Layer,
  Match,
  Option,
  pipe,
  Redacted,
  Schema,
} from 'effect'
import {
  HttpClient,
  type HttpClientError,
  HttpClientRequest,
  HttpClientResponse,
} from 'effect/http'

/**
 * Request-scoped service carrying the authenticated user's API JWT.
 * Provided per-request via provideAuth so that HttpClient interceptors
 * can read it from context automatically.
 */
export class CurrentJwt extends Context.Service<CurrentJwt, string>()(
  'CurrentJwt'
) {}

const KnowledgeQueryResult = Schema.Struct({
  answer: Schema.String,
  sources: Schema.Array(
    Schema.Struct({
      title: Schema.String,
      content: Schema.String,
      similarity: Schema.Finite,
    })
  ),
})
export type KnowledgeQueryResult = typeof KnowledgeQueryResult.Type

const MagicLinkSent = Schema.Struct({ message: Schema.String })

export interface IApiClient {
  readonly sendMagicLink: (params: {
    readonly email: string
    readonly callbackUrl: string
    readonly language?: LanguageCode | undefined
  }) => Effect.Effect<typeof MagicLinkSent.Type, ExternalServiceError>

  /** Signs the user in to the API with a session limited to `scopes`. */
  readonly issueServiceToken: (params: {
    readonly magicLinkCode: string
    readonly scopes: Array.NonEmptyReadonlyArray<Scope>
  }) => Effect.Effect<AuthResponse, ExternalServiceError>

  // ── Authenticated endpoints (JWT injected via HttpClient interceptor)
  readonly listPlants: (
    params?:
      | {
          readonly filter?: string | undefined
          readonly limit?: string | undefined
        }
      | undefined
  ) => Effect.Effect<PlantsListResponse, ExternalServiceError, CurrentJwt>

  readonly getPlant: (
    plantId: string
  ) => Effect.Effect<PlantDetail, ExternalServiceError, CurrentJwt>

  readonly createPlant: (
    body: EnhancedPlantCreateRequest
  ) => Effect.Effect<Plant, ExternalServiceError, CurrentJwt>

  readonly getCareLogs: (
    plantId: string,
    params?: { readonly limit?: string | undefined } | undefined
  ) => Effect.Effect<CareLogsListResponse, ExternalServiceError, CurrentJwt>

  readonly carePlant: (
    plantId: string,
    body: {
      readonly careType: CareType
      readonly notes?: string | undefined
    }
  ) => Effect.Effect<Plant, ExternalServiceError, CurrentJwt>

  readonly getCareTasks: Effect.Effect<
    CareTasksResponse,
    ExternalServiceError,
    CurrentJwt
  >

  readonly queryKnowledge: (
    question: string,
    plantName?: string | undefined
  ) => Effect.Effect<KnowledgeQueryResult, ExternalServiceError, CurrentJwt>

  readonly getRecentActivities: (params: {
    readonly limit: string
  }) => Effect.Effect<
    RecentActivitiesListResponse,
    ExternalServiceError,
    CurrentJwt
  >

  readonly getRooms: Effect.Effect<
    RoomListWithCountsResponse,
    ExternalServiceError,
    CurrentJwt
  >

  readonly searchPlantCatalog: (
    query: string
  ) => Effect.Effect<CatalogPlantListResponse, ExternalServiceError, CurrentJwt>

  readonly getVacation: Effect.Effect<
    VacationState,
    ExternalServiceError,
    CurrentJwt
  >

  readonly getUserSettings: Effect.Effect<
    UserSettings,
    ExternalServiceError,
    CurrentJwt
  >

  readonly getCurrentUser: Effect.Effect<
    UserProfile,
    ExternalServiceError,
    CurrentJwt
  >

  readonly getSubscription: Effect.Effect<
    SubscriptionInfo,
    ExternalServiceError,
    CurrentJwt
  >

  readonly refreshToken: (
    refreshToken: string
  ) => Effect.Effect<RefreshTokenResponse, ExternalServiceError>
}

// API request spans ran p99 0.17 s and at most 5.2 s over the 14 days to
// 2026-10-19, so 15 s only cuts off a hung API.
const API_TIMEOUT = Duration.seconds(15)

// /api/v1/knowledge/query embeds the question (RagService.retrieve at most 3.2 s
// over 60 days) under the API's own 30 s embedding deadline. 45 s lets that
// deadline report its own error first.
const KNOWLEDGE_QUERY_TIMEOUT = Duration.seconds(45)

export const PLANT_NOT_FOUND = 'Not found, or not one of your plants.'

/**
 * What an MCP client may see of a failed API call. The upstream message
 * carries the internal API URL, so it stays in the logs. `notFound` answers
 * a 403 or a 404 and names what the caller looked for.
 */
export const publicApiFailure = (
  error: ExternalServiceError,
  notFound: string
): string =>
  Match.value(error.statusCode).pipe(
    Match.when(Match.is(403, 404), () => notFound),
    Match.when(429, () => 'Too many requests. Try again in a minute.'),
    Match.orElse(
      () => 'The Lily service could not complete this request. Try again later.'
    )
  )

const includeEveryPlant = {
  includeCaretaking: 'true',
  includeCanopy: 'true',
} as const

export class ApiClient extends Context.Service<ApiClient, IApiClient>()(
  'ApiClient'
) {}

export const ApiClientLive = Layer.unwrap(
  Effect.gen(function* () {
    const baseUrl = yield* Config.String('API_BASE_URL')
    const serviceSecret = yield* Config.Redacted('SERVICE_TOKEN_SECRET')
    const secretValue = Redacted.value(serviceSecret)

    return Layer.effect(
      ApiClient,
      Effect.gen(function* () {
        const baseClient = yield* HttpClient.HttpClient

        const internalClient = pipe(
          baseClient,
          HttpClient.mapRequest(
            HttpClientRequest.setHeader('X-Service-Secret', secretValue)
          )
        )

        const authedClient = pipe(
          baseClient,
          HttpClient.mapRequestEffect((req) =>
            Effect.map(CurrentJwt, (jwt) =>
              pipe(
                req,
                HttpClientRequest.setHeader('Authorization', `Bearer ${jwt}`)
              )
            )
          )
        )

        const wrapHttpError = (err: HttpClientError.HttpClientError) =>
          new ExternalServiceError({
            service: 'lily-api',
            method: err.request.method,
            url: err.request.url,
            ...Option.match(Option.fromNullishOr(err.response), {
              onNone: () => ({}),
              onSome: (response) => ({ statusCode: response.status }),
            }),
            message: err.message,
          })

        const send =
          <R>(
            client: HttpClient.HttpClient.With<
              HttpClientError.HttpClientError,
              R
            >
          ) =>
          <S extends Schema.Decoder<unknown>>(schema: S) =>
          (
            request: HttpClientRequest.HttpClientRequest,
            timeout: Duration.Duration = API_TIMEOUT
          ): Effect.Effect<S['Type'], ExternalServiceError, R> =>
            pipe(
              request,
              client.execute,
              Effect.flatMap(HttpClientResponse.filterStatusOk),
              Effect.flatMap(HttpClientResponse.schemaBodyJson(schema)),
              Effect.scoped,
              Effect.catchTags({
                HttpClientError: (err) => Effect.fail(wrapHttpError(err)),
                SchemaError: (err) =>
                  Effect.fail(
                    new ExternalServiceError({
                      service: 'lily-api',
                      method: request.method,
                      url: request.url,
                      message: `Unexpected response body: ${err.message}`,
                    })
                  ),
              }),
              Effect.timeoutOrElse({
                duration: timeout,
                orElse: () =>
                  Effect.fail(
                    new ExternalServiceError({
                      service: 'lily-api',
                      method: request.method,
                      url: request.url,
                      message: `No response within ${Duration.format(timeout)}`,
                    })
                  ),
              })
            )

        // X-Service-Secret auth
        const internal = send(internalClient)
        // JWT from the CurrentJwt context
        const authed = send(authedClient)
        // No auth headers, for public endpoints like token refresh
        const unauthenticated = send(baseClient)

        return {
          sendMagicLink: (params) =>
            HttpClientRequest.post(`${baseUrl}/internal/magic-link`).pipe(
              HttpClientRequest.bodyJsonUnsafe(params),
              internal(MagicLinkSent),
              Effect.withSpan('ApiClient.sendMagicLink')
            ),

          issueServiceToken: (params) =>
            HttpClientRequest.post(`${baseUrl}/internal/service-token`).pipe(
              HttpClientRequest.bodyJsonUnsafe(params),
              internal(AuthResponse),
              Effect.withSpan('ApiClient.issueServiceToken')
            ),

          listPlants: (params) => {
            const query = new URLSearchParams(includeEveryPlant)
            if (params?.filter) query.set('filter', params.filter)
            if (params?.limit) query.set('limit', params.limit)
            return HttpClientRequest.get(
              `${baseUrl}${API_PREFIX}/plants?${query}`
            ).pipe(
              authed(PlantsListResponse),
              Effect.withSpan('ApiClient.listPlants')
            )
          },

          getPlant: (plantId) =>
            HttpClientRequest.get(
              `${baseUrl}${API_PREFIX}/plants/${encodeURIComponent(plantId)}`
            ).pipe(authed(PlantDetail), Effect.withSpan('ApiClient.getPlant')),

          createPlant: (body) =>
            HttpClientRequest.post(`${baseUrl}${API_PREFIX}/plants`).pipe(
              HttpClientRequest.bodyJsonUnsafe(body),
              authed(Plant),
              Effect.withSpan('ApiClient.createPlant')
            ),

          getCareLogs: (plantId, params) => {
            const query = new URLSearchParams()
            if (params?.limit) query.set('limit', params.limit)
            const qs = query.toString()
            return HttpClientRequest.get(
              `${baseUrl}${API_PREFIX}/plants/${encodeURIComponent(plantId)}/logs${qs ? `?${qs}` : ''}`
            ).pipe(
              authed(CareLogsListResponse),
              Effect.withSpan('ApiClient.getCareLogs')
            )
          },

          carePlant: (plantId, body) =>
            HttpClientRequest.post(
              `${baseUrl}${API_PREFIX}/plants/${encodeURIComponent(plantId)}/care`
            ).pipe(
              HttpClientRequest.bodyJsonUnsafe(body),
              authed(Plant),
              Effect.withSpan('ApiClient.carePlant')
            ),

          getCareTasks: HttpClientRequest.get(
            `${baseUrl}${API_PREFIX}/care-tasks?includeCanopy=true`
          ).pipe(
            authed(CareTasksResponse),
            Effect.withSpan('ApiClient.getCareTasks')
          ),

          queryKnowledge: (question, plantName) => {
            const body = pipe(
              Option.fromNullishOr(plantName),
              Option.match({
                onNone: () => ({ question }),
                onSome: (name) => ({ question, plantName: name }),
              })
            )
            return HttpClientRequest.post(
              `${baseUrl}${API_PREFIX}/knowledge/query`
            ).pipe(
              HttpClientRequest.bodyJsonUnsafe(body),
              (request) =>
                authed(KnowledgeQueryResult)(request, KNOWLEDGE_QUERY_TIMEOUT),
              Effect.withSpan('ApiClient.queryKnowledge')
            )
          },

          getRecentActivities: ({ limit }) =>
            HttpClientRequest.get(
              `${baseUrl}${API_PREFIX}/care-logs/recent?${new URLSearchParams({ limit })}`
            ).pipe(
              authed(RecentActivitiesListResponse),
              Effect.withSpan('ApiClient.getRecentActivities')
            ),

          getRooms: HttpClientRequest.get(
            `${baseUrl}${API_PREFIX}/rooms?includeCanopy=true`
          ).pipe(
            authed(RoomListWithCountsResponse),
            Effect.withSpan('ApiClient.getRooms')
          ),

          searchPlantCatalog: (query) =>
            HttpClientRequest.get(
              `${baseUrl}${API_PREFIX}/plant-catalog?${new URLSearchParams({ q: query })}`
            ).pipe(
              authed(CatalogPlantListResponse),
              Effect.withSpan('ApiClient.searchPlantCatalog')
            ),

          getVacation: HttpClientRequest.get(
            `${baseUrl}${API_PREFIX}/vacation`
          ).pipe(
            authed(VacationState),
            Effect.withSpan('ApiClient.getVacation')
          ),

          getUserSettings: HttpClientRequest.get(
            `${baseUrl}${API_PREFIX}/users/settings`
          ).pipe(
            authed(UserSettings),
            Effect.withSpan('ApiClient.getUserSettings')
          ),

          getCurrentUser: HttpClientRequest.get(
            `${baseUrl}${API_PREFIX}/auth/me`
          ).pipe(
            authed(UserProfile),
            Effect.withSpan('ApiClient.getCurrentUser')
          ),

          getSubscription: HttpClientRequest.get(
            `${baseUrl}${API_PREFIX}/subscriptions/current`
          ).pipe(
            authed(SubscriptionInfo),
            Effect.withSpan('ApiClient.getSubscription')
          ),

          refreshToken: (refreshTokenValue) =>
            HttpClientRequest.post(`${baseUrl}${API_PREFIX}/auth/refresh`).pipe(
              HttpClientRequest.bodyJsonUnsafe({
                refreshToken: refreshTokenValue,
              }),
              unauthenticated(RefreshTokenResponse),
              Effect.withSpan('ApiClient.refreshToken')
            ),
        }
      })
    )
  })
)
