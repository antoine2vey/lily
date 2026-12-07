import type { CareDay, CareType, LanguageCode } from '@lily/shared'
import {
  AIIdentifyResponse,
  API_PREFIX,
  CareTasksResponse,
  CatalogPlantListResponse,
  ExternalServiceError,
  Room,
  RoomListWithCountsResponse,
  SubscriptionInfo,
  VacationState,
} from '@lily/shared'
import {
  AuthResponse,
  RefreshTokenResponse,
  type Scope,
} from '@lily/shared/auth'
import {
  CareLogsListResponse,
  RecentActivitiesListResponse,
} from '@lily/shared/care-log'
import {
  type EnhancedPlantCreateRequest,
  Plant,
  type PlantDeathCause,
  PlantDetail,
  PlantsListResponse,
  type PlantUpdateRequest,
} from '@lily/shared/plant'
import { ReminderSettingsReply, UserSettings } from '@lily/shared/user'
import {
  Array,
  Config,
  Context,
  Deferred,
  Duration,
  Effect,
  Fiber,
  Layer,
  Match,
  Option,
  pipe,
  Redacted,
  Schema,
} from 'effect'
import {
  HttpBody,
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

const CareLogDeleted = Schema.Struct({ message: Schema.String })

/**
 * The reminder settings a connection may change through `PUT
 * /users/settings`. The API answers a connection with only the keys it set.
 */
export interface ReminderSettingsUpdate {
  readonly notifications?: {
    readonly careReminders?: boolean
    readonly doNotDisturb?: boolean
    readonly doNotDisturbStart?: string
    readonly doNotDisturbEnd?: string
  }
  readonly preferredNotificationTime?: string
}

/**
 * The API refused a write with a 400 or a 409 and said why, as in "This care
 * action was already logged today". Its `message` is the API's own sentence,
 * which names no internal URL.
 */
export class ApiRefusedError extends Schema.TaggedError<
  ApiRefusedError,
  { readonly brand: unique symbol }
>()('ApiRefusedError', {
  statusCode: Schema.Finite,
  message: Schema.String,
}) {}

type WriteFailure = ExternalServiceError | ApiRefusedError

/**
 * A wait the API gives for a spent limit, in whole seconds, at most the hour
 * of its longest magic-link window. Any other value is no wait at all.
 */
const RetryAfterSeconds = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: 3600 })
)

/**
 * The API answered 429: a rate limit is spent. `retryAfter` is how many
 * seconds remain until it allows the next request, when its body says so.
 */
export class ApiRateLimitedError extends Schema.TaggedError<
  ApiRateLimitedError,
  { readonly brand: unique symbol }
>()('ApiRateLimitedError', {
  retryAfter: Schema.Option(RetryAfterSeconds),
}) {}

/**
 * The API refused an identification because the plan's monthly
 * identifications are used. `limit` is how many the plan includes.
 */
export class IdentifyLimitError extends Schema.TaggedError<
  IdentifyLimitError,
  { readonly brand: unique symbol }
>()('IdentifyLimitError', { limit: Schema.Finite }) {}

/**
 * The API answered an identification, so it spent one of the month's
 * identifications, but the MCP cannot read the answer. The API and the MCP
 * deploy separately, so the answer's schema can change under the MCP.
 */
export class IdentifyUnreadableError extends Schema.TaggedError<
  IdentifyUnreadableError,
  { readonly brand: unique symbol }
>()('IdentifyUnreadableError', { message: Schema.String }) {}

/** A photo to identify, with the type its first bytes name. */
export interface PlantPhoto {
  readonly bytes: Uint8Array<ArrayBuffer>
  readonly contentType: string
  readonly extension: string
}

export interface IApiClient {
  readonly sendMagicLink: (params: {
    readonly email: string
    readonly callbackUrl: string
    readonly language?: LanguageCode | undefined
    readonly clientIp?: string | undefined
  }) => Effect.Effect<
    typeof MagicLinkSent.Type,
    ExternalServiceError | ApiRateLimitedError
  >

  /**
   * Signs the user in to the API with a session limited to `scopes`. An
   * email without an account gets one, in `timezone` and `language`.
   */
  readonly issueServiceToken: (params: {
    readonly magicLinkCode: string
    readonly scopes: Array.NonEmptyReadonlyArray<Scope>
    readonly timezone?: string | undefined
    readonly language?: LanguageCode | undefined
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
  ) => Effect.Effect<Plant, WriteFailure, CurrentJwt>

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
  ) => Effect.Effect<Plant, WriteFailure, CurrentJwt>

  readonly updatePlant: (
    plantId: string,
    body: PlantUpdateRequest
  ) => Effect.Effect<Plant, WriteFailure, CurrentJwt>

  readonly markPlantDead: (
    plantId: string,
    body: {
      readonly cause: PlantDeathCause
      readonly note?: string | undefined
    }
  ) => Effect.Effect<Plant, WriteFailure, CurrentJwt>

  readonly deletePlant: (
    plantId: string
  ) => Effect.Effect<Plant, WriteFailure, CurrentJwt>

  readonly deleteCareLog: (
    plantId: string,
    careLogId: string
  ) => Effect.Effect<typeof CareLogDeleted.Type, WriteFailure, CurrentJwt>

  readonly createRoom: (body: {
    readonly name: string
    readonly isOutdoor: boolean
    readonly owner: 'me' | 'canopy'
  }) => Effect.Effect<Room, WriteFailure, CurrentJwt>

  readonly setVacation: (days: {
    readonly start: CareDay
    readonly end: CareDay
  }) => Effect.Effect<VacationState, WriteFailure, CurrentJwt>

  readonly cancelVacation: Effect.Effect<
    VacationState,
    WriteFailure,
    CurrentJwt
  >

  readonly updateReminders: (
    body: ReminderSettingsUpdate
  ) => Effect.Effect<ReminderSettingsReply, WriteFailure, CurrentJwt>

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

  /** The catalog entries whose names contain `query`, or every entry without it. */
  readonly searchPlantCatalog: (
    query?: string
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

  readonly getSubscription: Effect.Effect<
    SubscriptionInfo,
    ExternalServiceError,
    CurrentJwt
  >

  readonly refreshToken: (
    refreshToken: string
  ) => Effect.Effect<RefreshTokenResponse, ExternalServiceError>

  /**
   * Sends a photo to identify, which spends one of the month's
   * identifications. It succeeds once the connection has read the whole
   * photo, with the fiber that waits for the answer, so the caller can let
   * the photo go before the API answers.
   */
  readonly identifyPlant: (
    photo: PlantPhoto,
    locale: LanguageCode
  ) => Effect.Effect<
    Fiber.Fiber<
      AIIdentifyResponse,
      WriteFailure | IdentifyLimitError | IdentifyUnreadableError
    >,
    never,
    CurrentJwt
  >
}

// API request spans ran p99 0.17 s and at most 5.2 s over the 14 days to
// 2026-10-19, so 15 s only cuts off a hung API.
const API_TIMEOUT = Duration.seconds(15)

// /api/v1/knowledge/query embeds the question (RagService.retrieve at most 3.2 s
// over 60 days) under the API's own 30 s embedding deadline. 45 s lets that
// deadline report its own error first.
const KNOWLEDGE_QUERY_TIMEOUT = Duration.seconds(45)

// /api/v1/plants/ai-identify makes up to three vision calls of at most 30 s
// each (`withQualityRetry`, `OPENAI_TIMEOUTS.vision`), after the upload. 100 s
// lets the API finish or fail on its own, and stays under the server's 120 s
// idle timeout.
const IDENTIFY_TIMEOUT = Duration.seconds(100)

export const PLANT_NOT_FOUND = 'Not found, or not one of your plants.'

/**
 * What an MCP client may see of a failed API call. The upstream message
 * carries the internal API URL, so it stays in the logs. `notFound` answers
 * a 404 and names what the caller looked for. `refused` answers a 403, and
 * is `notFound` unless the caller says otherwise: a write tool says that
 * Lily refused the change, since the API answers 403 for a record the caller
 * can see but may not change.
 */
export const publicApiFailure = (
  error: ExternalServiceError,
  notFound: string,
  refused: string = notFound
): string =>
  Match.value(error.statusCode).pipe(
    Match.when(403, () => refused),
    Match.when(404, () => notFound),
    Match.when(429, () => 'Too many requests. Try again in a minute.'),
    Match.orElse(
      () => 'The Lily service could not complete this request. Try again later.'
    )
  )

const REFUSAL_STATUSES: ReadonlyArray<number> = [400, 409]

const RefusalBody = Schema.Struct({ message: Schema.String })

const RateLimitBody = Schema.Struct({ retryAfter: RetryAfterSeconds })

const LimitBody = Schema.TaggedStruct('LimitExceededError', {
  limit: Schema.Finite,
})

/**
 * The multipart body of `POST /plants/ai-identify`: `locale`, then the photo
 * as `images`. The stream lets go of each part once the connection has read
 * it, and calls `onRead` after the last, so the photo leaves memory before
 * the API answers.
 */
const identifyBody = (
  photo: PlantPhoto,
  locale: LanguageCode,
  onRead: () => void
) => {
  const boundary = `lily-${crypto.randomUUID()}`
  const text = (value: string) => new TextEncoder().encode(value)
  const parts: Uint8Array[] = [
    text(
      `--${boundary}\r\nContent-Disposition: form-data; name="locale"\r\n\r\n${locale}\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="images"; filename="photo.${photo.extension}"\r\n` +
        `Content-Type: ${photo.contentType}\r\n\r\n`
    ),
    photo.bytes,
    text(`\r\n--${boundary}--\r\n`),
  ]
  const body = new ReadableStream<Uint8Array>(
    {
      pull: (controller) =>
        Option.match(Option.fromNullishOr(parts.shift()), {
          onNone: () => {
            controller.close()
            onRead()
          },
          onSome: (part) => controller.enqueue(part),
        }),
    },
    { highWaterMark: 0 }
  )
  return HttpBody.raw(body, {
    contentType: `multipart/form-data; boundary=${boundary}`,
  })
}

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

        const failWith = (err: HttpClientError.HttpClientError) =>
          Effect.fail(wrapHttpError(err))

        /**
         * A 400 or a 409 whose body says why becomes `ApiRefusedError`, so
         * the model reads the API's reason. Any other failure stays an
         * `ExternalServiceError`.
         */
        const refusedWithReason = (err: HttpClientError.HttpClientError) =>
          pipe(
            Option.fromNullishOr(err.response),
            Option.filter((response) =>
              Array.contains(REFUSAL_STATUSES, response.status)
            ),
            Option.match({
              onNone: () => failWith(err),
              onSome: (response) =>
                pipe(
                  response,
                  HttpClientResponse.schemaBodyJson(RefusalBody),
                  Effect.flatMap(({ message }) =>
                    Effect.fail(
                      new ApiRefusedError({
                        statusCode: response.status,
                        message,
                      })
                    )
                  ),
                  Effect.catchTags({
                    HttpClientError: () => failWith(err),
                    SchemaError: () => failWith(err),
                  })
                ),
            })
          )

        /** A 429 becomes `ApiRateLimitedError`, with the wait its body gives. */
        const rateLimited = (err: HttpClientError.HttpClientError) =>
          pipe(
            Option.fromNullishOr(err.response),
            Option.filter((response) => response.status === 429),
            Option.match({
              onNone: () => failWith(err),
              onSome: (response) =>
                pipe(
                  response,
                  HttpClientResponse.schemaBodyJson(RateLimitBody),
                  Effect.map(({ retryAfter }) => Option.some(retryAfter)),
                  Effect.catchTags({
                    HttpClientError: () => Effect.succeedNone,
                    SchemaError: () => Effect.succeedNone,
                  }),
                  Effect.flatMap((retryAfter) =>
                    Effect.fail(new ApiRateLimitedError({ retryAfter }))
                  )
                ),
            })
          )

        /**
         * A 403 that names `LimitExceededError` becomes `IdentifyLimitError`,
         * without the API's own message, which offers an upgrade. A 2xx
         * whose body cannot be read becomes `IdentifyUnreadableError`. Any
         * other failure is read as a write's.
         */
        const identifyRefused = (
          err: HttpClientError.HttpClientError
        ): Effect.Effect<
          never,
          | ExternalServiceError
          | ApiRefusedError
          | IdentifyLimitError
          | IdentifyUnreadableError
        > =>
          Option.match(Option.fromNullishOr(err.response), {
            onNone: () => failWith(err),
            onSome: (response) =>
              Match.value(response.status).pipe(
                Match.when(403, () =>
                  pipe(
                    response,
                    HttpClientResponse.schemaBodyJson(LimitBody),
                    Effect.flatMap(({ limit }) =>
                      Effect.fail(new IdentifyLimitError({ limit }))
                    ),
                    Effect.catchTags({
                      HttpClientError: () => failWith(err),
                      SchemaError: () => failWith(err),
                    })
                  )
                ),
                Match.when(
                  (status) => status >= 200 && status < 300,
                  () =>
                    Effect.fail(
                      new IdentifyUnreadableError({ message: err.message })
                    )
                ),
                Match.orElse(() => refusedWithReason(err))
              ),
          })

        const send =
          <R, E = never>(
            client: HttpClient.HttpClient.With<
              HttpClientError.HttpClientError,
              R
            >,
            onHttpError: (
              err: HttpClientError.HttpClientError
            ) => Effect.Effect<never, ExternalServiceError | E> = failWith
          ) =>
          <S extends Schema.Decoder<unknown>>(schema: S) =>
          (
            request: HttpClientRequest.HttpClientRequest,
            timeout: Duration.Duration = API_TIMEOUT
          ): Effect.Effect<S['Type'], ExternalServiceError | E, R> =>
            pipe(
              request,
              client.execute,
              Effect.flatMap(HttpClientResponse.filterStatusOk),
              Effect.flatMap(HttpClientResponse.schemaBodyJson(schema)),
              Effect.catchTags({
                HttpClientError: onHttpError,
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
              Effect.scoped,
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
        // A 429 reaches the caller as a spent limit
        const internalLimited = send(internalClient, rateLimited)
        // JWT from the CurrentJwt context
        const authed = send(authedClient)
        // A write the API refuses with a reason reaches the model as that reason
        const authedWrite = send(authedClient, refusedWithReason)
        // A spent quota reaches the model as IdentifyLimitError
        const authedIdentify = send(authedClient, identifyRefused)
        // No auth headers, for public endpoints like token refresh
        const unauthenticated = send(baseClient)

        return {
          sendMagicLink: (params) =>
            HttpClientRequest.post(`${baseUrl}/internal/magic-link`).pipe(
              HttpClientRequest.bodyJsonUnsafe(params),
              internalLimited(MagicLinkSent),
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
              authedWrite(Plant),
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
              authedWrite(Plant),
              Effect.withSpan('ApiClient.carePlant')
            ),

          updatePlant: (plantId, body) =>
            HttpClientRequest.put(
              `${baseUrl}${API_PREFIX}/plants/${encodeURIComponent(plantId)}`
            ).pipe(
              HttpClientRequest.bodyFormDataRecord({
                data: JSON.stringify(body),
              }),
              authedWrite(Plant),
              Effect.withSpan('ApiClient.updatePlant')
            ),

          markPlantDead: (plantId, body) =>
            HttpClientRequest.post(
              `${baseUrl}${API_PREFIX}/plants/${encodeURIComponent(plantId)}/death`
            ).pipe(
              HttpClientRequest.bodyJsonUnsafe(body),
              authedWrite(Plant),
              Effect.withSpan('ApiClient.markPlantDead')
            ),

          deletePlant: (plantId) =>
            HttpClientRequest.delete(
              `${baseUrl}${API_PREFIX}/plants/${encodeURIComponent(plantId)}`
            ).pipe(
              authedWrite(Plant),
              Effect.withSpan('ApiClient.deletePlant')
            ),

          deleteCareLog: (plantId, careLogId) =>
            HttpClientRequest.delete(
              `${baseUrl}${API_PREFIX}/plants/${encodeURIComponent(plantId)}/logs/${encodeURIComponent(careLogId)}`
            ).pipe(
              authedWrite(CareLogDeleted),
              Effect.withSpan('ApiClient.deleteCareLog')
            ),

          createRoom: (body) =>
            HttpClientRequest.post(`${baseUrl}${API_PREFIX}/rooms`).pipe(
              HttpClientRequest.bodyJsonUnsafe(body),
              authedWrite(Room),
              Effect.withSpan('ApiClient.createRoom')
            ),

          setVacation: ({ start, end }) =>
            HttpClientRequest.put(`${baseUrl}${API_PREFIX}/vacation`).pipe(
              HttpClientRequest.bodyJsonUnsafe({
                startDate: `${start}T00:00:00.000Z`,
                endDate: `${end}T00:00:00.000Z`,
              }),
              authedWrite(VacationState),
              Effect.withSpan('ApiClient.setVacation')
            ),

          cancelVacation: HttpClientRequest.delete(
            `${baseUrl}${API_PREFIX}/vacation`
          ).pipe(
            authedWrite(VacationState),
            Effect.withSpan('ApiClient.cancelVacation')
          ),

          updateReminders: (body) =>
            HttpClientRequest.put(
              `${baseUrl}${API_PREFIX}/users/settings`
            ).pipe(
              HttpClientRequest.bodyJsonUnsafe(body),
              authedWrite(ReminderSettingsReply),
              Effect.withSpan('ApiClient.updateReminders')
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
            HttpClientRequest.get(`${baseUrl}${API_PREFIX}/plant-catalog`).pipe(
              HttpClientRequest.setUrlParams(
                Option.match(Option.fromUndefinedOr(query), {
                  onNone: () => ({}),
                  onSome: (q) => ({ q }),
                })
              ),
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

          identifyPlant: (photo, locale) =>
            Effect.gen(function* () {
              const sent = yield* Deferred.make<void>()
              const answer = yield* HttpClientRequest.post(
                `${baseUrl}${API_PREFIX}/plants/ai-identify`
              ).pipe(
                HttpClientRequest.setBody(
                  identifyBody(photo, locale, () =>
                    Deferred.doneUnsafe(sent, Effect.void)
                  )
                ),
                (request) =>
                  authedIdentify(Schema.Unknown)(request, IDENTIFY_TIMEOUT),
                Effect.flatMap((body) =>
                  Schema.decodeUnknownEffect(AIIdentifyResponse)(body).pipe(
                    Effect.catchTag('SchemaError', (err) =>
                      Effect.fail(
                        new IdentifyUnreadableError({ message: err.message })
                      )
                    )
                  )
                ),
                Effect.withSpan('ApiClient.identifyPlant'),
                Effect.forkChild
              )
              yield* Effect.raceFirst(Deferred.await(sent), Fiber.await(answer))
              return answer
            }),
        }
      })
    )
  })
)
