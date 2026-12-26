import { Api } from '@lily/api/api'
import {
  type ActivityNotFoundError,
  type ActivityStartMismatchError,
  type AlreadyCaredTodayError,
  type AlreadyInCanopyError,
  API_PREFIX,
  type CannotDelegateSelfError,
  type CanopyFullError,
  type CanopyInviteExpiredError,
  type CanopyInviteeAlreadyMemberError,
  type CanopyInviteNotFoundError,
  type CanopyMemberNotFoundError,
  type CanopyNotFoundError,
  type CareLogNotFoundError,
  type DelegationDateError,
  type DelegationOverlapError,
  type DeviceTokenNotFoundError,
  type GiftCodeAlreadyRedeemedError,
  type GiftCodeExhaustedError,
  type GiftCodeExpiredError,
  type GiftCodeInactiveError,
  type GiftCodeNotFoundError,
  type IdempotencyKeyReusedError,
  type InvalidSubscriptionStatusError,
  type LimitExceededError,
  type NotCanopyOwnerError,
  type NotificationNotFoundError,
  type PaymentProviderError,
  type PlantAlreadyDeadError,
  type PlantInDelegationError,
  type PlantNotDeadError,
  type PlantNotFoundError,
  type RoomNotFoundError,
  type SessionNotFoundError,
  type SubscriptionNotFoundError,
  UnauthorizedError,
  type UserNotFoundError,
} from '@lily/shared'
import {
  type UseMutationOptions,
  type UseMutationResult,
  type UseQueryOptions,
  useMutation,
  useQuery,
} from '@tanstack/react-query'
import {
  Array as A,
  Cause,
  Clock,
  Context,
  Deferred,
  Effect,
  Exit,
  Layer,
  Match,
  Option,
  pipe,
  Ref,
  Result,
  Schema,
  String as Str,
} from 'effect'
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  type HttpClientResponse,
} from 'effect/http'
import { HttpApiClient } from 'effect/http-api'
import * as SecureStore from 'expo-secure-store'
import {
  addAuthBreadcrumb,
  trackAuthAnomaly,
  trackForcedLogout,
} from '@/utils/auth-telemetry'
import { effectQueryKey } from '@/utils/query-keys'
import { KEYCHAIN_OPTIONS } from '@/utils/storage'

export const ACCESS_TOKEN_KEY = 'lily_access_token'
export const REFRESH_TOKEN_KEY = 'lily_refresh_token'

const rawApiUrl = pipe(
  Option.fromNullishOr(process.env.EXPO_PUBLIC_API_URL),
  Option.getOrThrow
)

if (!rawApiUrl) {
  throw new Error(
    'EXPO_PUBLIC_API_URL is not set. Ensure it is configured in eas.json or .env'
  )
}

// Warn and strip trailing slash to prevent double-slash issues in API calls
if (pipe(rawApiUrl, Str.endsWith('/'))) {
  console.warn(
    `[API Client] EXPO_PUBLIC_API_URL should not end with a trailing slash: "${rawApiUrl}". Removing it automatically.`
  )
}

export const API_BASE_URL = pipe(rawApiUrl, Str.replace(/\/+$/, ''))

// Callback for auth failure (token refresh failed)
let onAuthFailure: (() => void) | null = null

/**
 * Set the callback to be invoked when token refresh fails.
 * This allows AuthContext to trigger logout when refresh tokens expire.
 */
export const setOnAuthFailure = (callback: (() => void) | null): void => {
  onAuthFailure = callback
}

/**
 * All possible API errors as discriminated union
 */
export type ApiFailure =
  | ActivityNotFoundError
  | ActivityStartMismatchError
  | UnauthorizedError
  | SessionNotFoundError
  | LimitExceededError
  | PlantNotFoundError
  | PlantAlreadyDeadError
  | PlantNotDeadError
  | RoomNotFoundError
  | UserNotFoundError
  | PaymentProviderError
  | CareLogNotFoundError
  | DeviceTokenNotFoundError
  | NotificationNotFoundError
  | SubscriptionNotFoundError
  | InvalidSubscriptionStatusError
  | GiftCodeNotFoundError
  | GiftCodeInactiveError
  | GiftCodeExpiredError
  | GiftCodeExhaustedError
  | GiftCodeAlreadyRedeemedError
  | CanopyNotFoundError
  | AlreadyInCanopyError
  | CanopyFullError
  | CanopyMemberNotFoundError
  | CanopyInviteNotFoundError
  | CanopyInviteExpiredError
  | CanopyInviteeAlreadyMemberError
  | NotCanopyOwnerError
  | PlantInDelegationError
  | AlreadyCaredTodayError
  | DelegationOverlapError
  | DelegationDateError
  | CannotDelegateSelfError
  | IdempotencyKeyReusedError
  | { readonly _tag: 'NetworkError'; readonly message: string }
  | { readonly _tag: 'UnknownError'; readonly message: string }

/**
 * Known error tags for type narrowing
 */
const KNOWN_ERROR_TAGS = [
  'ActivityNotFoundError',
  'ActivityStartMismatchError',
  'UnauthorizedError',
  'SessionNotFoundError',
  'LimitExceededError',
  'PlantNotFoundError',
  'PlantAlreadyDeadError',
  'PlantNotDeadError',
  'RoomNotFoundError',
  'UserNotFoundError',
  'PaymentProviderError',
  'CareLogNotFoundError',
  'DeviceTokenNotFoundError',
  'NotificationNotFoundError',
  'SubscriptionNotFoundError',
  'InvalidSubscriptionStatusError',
  'GiftCodeNotFoundError',
  'GiftCodeInactiveError',
  'GiftCodeExpiredError',
  'GiftCodeExhaustedError',
  'GiftCodeAlreadyRedeemedError',
  'CanopyNotFoundError',
  'AlreadyInCanopyError',
  'CanopyFullError',
  'CanopyMemberNotFoundError',
  'CanopyInviteNotFoundError',
  'CanopyInviteExpiredError',
  'NotCanopyOwnerError',
  'PlantInDelegationError',
  'AlreadyCaredTodayError',
  'DelegationOverlapError',
  'DelegationDateError',
  'CannotDelegateSelfError',
  'IdempotencyKeyReusedError',
] as const

type KnownErrorTag = (typeof KNOWN_ERROR_TAGS)[number]

/**
 * Type guard to check if a value is a known API error
 */
function isKnownError(
  value: unknown
): value is ApiFailure & { _tag: KnownErrorTag } {
  if (value === null || typeof value !== 'object') {
    return false
  }

  // Access _tag directly - it may be a getter on the prototype
  const tagValue = (value as { _tag?: unknown })._tag

  if (typeof tagValue !== 'string') {
    return false
  }

  return A.contains(KNOWN_ERROR_TAGS, tagValue as KnownErrorTag)
}

/**
 * Extract a readable message from an unknown error.
 * Handles Error instances, ApiFailure objects, strings, and other types.
 */
export function extractErrorMessage(error: unknown): string {
  return getErrorMessage(error)
}

export function extractErrorField(
  error: unknown,
  field: string
): string | undefined {
  const result = Schema.decodeUnknownOption(
    Schema.Struct({ [field]: Schema.String })
  )(error)
  return Option.map(result, (r) => r[field]).pipe(Option.getOrUndefined)
}

function getErrorMessage(error: unknown): string {
  if (typeof error === 'string') {
    return error
  }
  if (error !== null && typeof error === 'object') {
    // Access message directly - it may be a getter on the prototype.
    // Tagged errors without a `message` field have an empty one; those fall
    // through to their serialized fields.
    const msg = (error as { message?: unknown }).message
    if (typeof msg === 'string' && msg !== '') {
      return msg
    }
  }
  try {
    return JSON.stringify(error)
  } catch {
    return 'Unknown error occurred'
  }
}

/**
 * Try to extract a known error from a value, handling nested structures
 */
function tryExtractKnownError(value: unknown): Option.Option<ApiFailure> {
  if (isKnownError(value)) {
    return Option.some(value)
  }

  if (value === null || typeof value !== 'object') {
    return Option.none()
  }

  // Check if it's wrapped in an object with an 'error' property
  const errorProp = (value as { error?: unknown }).error
  if (errorProp !== undefined && isKnownError(errorProp)) {
    return Option.some(errorProp)
  }

  // Check if it has a cause property (Effect error wrapping)
  const causeProp = (value as { cause?: unknown }).cause
  if (causeProp !== undefined && isKnownError(causeProp)) {
    return Option.some(causeProp)
  }

  return Option.none()
}

/**
 * Extract typed error from Effect Cause directly
 */
function extractApiFailureFromCause(cause: Cause.Cause<unknown>): ApiFailure {
  const failureOpt = Cause.findErrorOption(cause)

  if (Option.isSome(failureOpt)) {
    const failure = failureOpt.value

    if (isKnownError(failure)) {
      return failure
    }

    const extracted = tryExtractKnownError(failure)
    if (Option.isSome(extracted)) {
      return extracted.value
    }

    return {
      _tag: 'UnknownError' as const,
      message: getErrorMessage(failure),
    }
  }

  const defectResult = Cause.findDefect(cause)
  if (Result.isSuccess(defectResult)) {
    const defect = defectResult.success
    if (isKnownError(defect)) {
      return defect
    }
    const extracted = tryExtractKnownError(defect)
    if (Option.isSome(extracted)) {
      return extracted.value
    }
    return {
      _tag: 'UnknownError' as const,
      message: getErrorMessage(defect),
    }
  }

  return {
    _tag: 'UnknownError' as const,
    message: 'Unknown error occurred',
  }
}

/**
 * Check if an error is a 401 Unauthorized error
 */
function isUnauthorizedError(error: ApiFailure): boolean {
  return pipe(
    Match.value(error),
    Match.when({ _tag: 'UnauthorizedError' }, () => true),
    Match.when({ _tag: 'SessionNotFoundError' }, () => true),
    Match.orElse(() => false)
  )
}

/**
 * Check whether an unknown thrown value is (or wraps) a 401-style auth
 * error. Handles ApiFailure objects thrown by apiEffectRunner as well as
 * UnknownException wrappers from Effect.tryPromise.
 */
export function isAuthFailureError(error: unknown): boolean {
  return pipe(
    tryExtractKnownError(error),
    Option.map(isUnauthorizedError),
    Option.getOrElse(() => false)
  )
}

// Coordination for token refresh across concurrent callers:
// - `inFlight` makes the refresh single-flight
// - `lastRefresh` lets 401s that raced with a just-completed refresh reuse
//   its result instead of rotating the refresh token again — a cold-start
//   burst of expired-token requests collapses into a single rotation
type RefreshState = {
  readonly inFlight: Option.Option<Deferred.Deferred<string, ApiFailure>>
  readonly lastRefresh: Option.Option<{
    readonly token: string
    readonly atMillis: number
  }>
}

// A refresh that completed this recently satisfies new refresh requests
// directly (requests already in flight when it finished still carry the old
// access token and will 401 without needing another rotation)
const REFRESH_REUSE_WINDOW_MS = 10_000

// Global ref for refresh state (initialized lazily)
let refreshStateRef: Ref.Ref<RefreshState> | null = null

const getRefreshStateRef = Effect.gen(function* () {
  if (refreshStateRef === null) {
    refreshStateRef = yield* Ref.make<RefreshState>({
      inFlight: Option.none(),
      lastRefresh: Option.none(),
    })
  }
  return refreshStateRef
})

// This caller's role, decided atomically inside Ref.modify
type RefreshRole =
  | { readonly _tag: 'Reuse'; readonly token: string }
  | {
      readonly _tag: 'Await'
      readonly deferred: Deferred.Deferred<string, ApiFailure>
    }
  | { readonly _tag: 'Refresh' }

/**
 * Get the current access token from secure storage
 */
const getAccessToken = Effect.tryPromise({
  try: () => SecureStore.getItemAsync(ACCESS_TOKEN_KEY),
  catch: () => null,
})

/**
 * Refresh the access token using the stored refresh token.
 *
 * The server rotates the refresh token on every use and revokes the old one,
 * so exactly one refresh may run at a time and its result must be shared:
 * a duplicate request presenting the same (now revoked) token gets rejected
 * and would log the user out. The role decision below happens in a single
 * atomic Ref.modify so two concurrent callers can never both start a POST.
 */
const refreshAccessToken: Effect.Effect<string, ApiFailure> = Effect.gen(
  function* () {
    const stateRef = yield* getRefreshStateRef
    const nowMillis = yield* Clock.currentTimeMillis
    const deferred = yield* Deferred.make<string, ApiFailure>()

    const claimRefresh = (state: RefreshState): [RefreshRole, RefreshState] => [
      { _tag: 'Refresh' },
      { ...state, inFlight: Option.some(deferred) },
    ]

    const role = yield* Ref.modify(
      stateRef,
      (state): [RefreshRole, RefreshState] =>
        pipe(
          state.inFlight,
          Option.match({
            onSome: (existing): [RefreshRole, RefreshState] => [
              { _tag: 'Await', deferred: existing },
              state,
            ],
            onNone: (): [RefreshRole, RefreshState] =>
              pipe(
                state.lastRefresh,
                Option.match({
                  onSome: (last): [RefreshRole, RefreshState] =>
                    nowMillis - last.atMillis <= REFRESH_REUSE_WINDOW_MS
                      ? [{ _tag: 'Reuse', token: last.token }, state]
                      : claimRefresh(state),
                  onNone: () => claimRefresh(state),
                })
              ),
          })
        )
    )

    return yield* pipe(
      Match.value(role),
      Match.when({ _tag: 'Reuse' }, ({ token }) => Effect.succeed(token)),
      Match.when({ _tag: 'Await' }, ({ deferred: existing }) =>
        Deferred.await(existing)
      ),
      Match.when({ _tag: 'Refresh' }, () => performRefresh(stateRef, deferred)),
      Match.exhaustive
    )
  }
)

/**
 * The single in-flight refresh POST. Resolves `deferred` so concurrent
 * callers get the same outcome, and records the result in `lastRefresh`.
 */
const performRefresh = (
  stateRef: Ref.Ref<RefreshState>,
  deferred: Deferred.Deferred<string, ApiFailure>
): Effect.Effect<string, ApiFailure> =>
  Effect.tryPromise({
    try: async () => {
      const refreshToken = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY)
      if (!refreshToken) {
        addAuthBreadcrumb('refresh_no_token_stored')
        throw new Error('No refresh token')
      }

      addAuthBreadcrumb('refresh_started')
      const response = await fetch(
        `${API_BASE_URL}${API_PREFIX}/auth/refresh`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ refreshToken }),
        }
      )

      if (!response.ok) {
        // Only clear tokens on auth errors, not server errors
        if (response.status === 401 || response.status === 403) {
          // Guard against wiping tokens another refresh just stored: only
          // clear storage if it still holds the token we presented
          const storedNow = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY)
          if (storedNow !== null && storedNow !== refreshToken) {
            const currentAccess =
              await SecureStore.getItemAsync(ACCESS_TOKEN_KEY)
            if (currentAccess) {
              trackAuthAnomaly('refresh_race_recovered', {
                status: response.status,
              })
              return currentAccess
            }
          }
          await SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY)
          await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY)
          trackAuthAnomaly('refresh_rejected', { status: response.status })
        } else {
          // 429 (throttled) and 5xx land here — session stays intact
          trackAuthAnomaly('refresh_failed_transient', {
            status: response.status,
          })
        }
        throw new Error(`Refresh failed: ${response.status}`)
      }

      const data = await response.json()
      const newAccessToken = data.accessToken as string
      const newRefreshToken = data.refreshToken as string

      // Store both tokens (server rotates refresh tokens)
      await SecureStore.setItemAsync(
        ACCESS_TOKEN_KEY,
        newAccessToken,
        KEYCHAIN_OPTIONS
      )
      if (newRefreshToken) {
        await SecureStore.setItemAsync(
          REFRESH_TOKEN_KEY,
          newRefreshToken,
          KEYCHAIN_OPTIONS
        )
      }

      addAuthBreadcrumb('refresh_succeeded')
      return newAccessToken
    },
    catch: (error): ApiFailure => {
      const message =
        error instanceof Error ? error.message : 'Token refresh failed'
      // Only treat as auth error if it was an actual auth failure
      const isAuthFailure =
        pipe(message, Str.includes('401')) ||
        pipe(message, Str.includes('403')) ||
        pipe(message, Str.includes('No refresh token'))

      if (isAuthFailure) {
        return new UnauthorizedError({ message })
      }
      // Network/server errors should not be treated as auth failures
      return {
        _tag: 'UnknownError' as const,
        message: `Token refresh failed: ${message}`,
      }
    },
  }).pipe(
    Effect.tap((token) =>
      Effect.gen(function* () {
        const atMillis = yield* Clock.currentTimeMillis
        yield* Ref.set(stateRef, {
          inFlight: Option.none(),
          lastRefresh: Option.some({ token, atMillis }),
        })
        yield* Deferred.succeed(deferred, token)
      })
    ),
    Effect.tapError((error) =>
      Effect.gen(function* () {
        yield* Ref.update(stateRef, (state) => ({
          ...state,
          inFlight: Option.none(),
        }))
        yield* Deferred.fail(deferred, error)
      })
    )
  )

/**
 * Promise-based token refresh for backwards compatibility with upload.ts
 * Returns null if refresh fails (for interop with existing error handling)
 */
export async function refreshAccessTokenAsync(): Promise<string | null> {
  const exit = await Effect.runPromiseExit(refreshAccessToken)
  return Exit.match(exit, {
    onSuccess: (token) => token,
    onFailure: () => null,
  })
}

/**
 * Dev-only artificial latency before every API request, to see loading states
 * against a local API that answers in milliseconds. Set it when starting Metro:
 * `EXPO_PUBLIC_DEV_API_LATENCY_MS=1500 bun run --filter=@lily/app start`.
 */
const DEV_API_LATENCY_MS = pipe(
  Option.fromNullishOr(process.env.EXPO_PUBLIC_DEV_API_LATENCY_MS),
  Option.map(Number),
  Option.filter((ms) => __DEV__ && Number.isFinite(ms) && ms > 0)
)

type Client = HttpApiClient.ForApi<typeof Api>

class ApiClient extends Context.Service<ApiClient>()('ApiClient', {
  make: Effect.gen(function* () {
    return {
      client: yield* HttpApiClient.make(Api, {
        baseUrl: API_BASE_URL,
        transformClient: (httpClient: HttpClient.HttpClient) =>
          HttpClient.mapRequestEffect(httpClient, (request) =>
            Effect.gen(function* () {
              if (Option.isSome(DEV_API_LATENCY_MS)) {
                yield* Effect.sleep(DEV_API_LATENCY_MS.value)
              }
              const token = yield* getAccessToken
              return pipe(
                Option.fromNullishOr(token),
                Option.match({
                  onNone: () => request,
                  onSome: (t) =>
                    HttpClientRequest.setHeader(
                      request,
                      'Authorization',
                      `Bearer ${t}`
                    ),
                })
              )
            })
          ) as HttpClient.HttpClient,
      }),
    }
  }),
}) {
  static readonly layer = Layer.effect(this, this.make).pipe(
    Layer.provide(FetchHttpClient.layer)
  )
}

export type GetRequestParams<
  X extends keyof Client,
  Y extends keyof Client[X],
  // biome-ignore lint/suspicious/noExplicitAny: needed for conditional type matching
> = Client[X][Y] extends (...args: any[]) => any
  ? Parameters<Client[X][Y]>[0]
  : never

type GetReturnType<
  X extends keyof Client,
  Y extends keyof Client[X],
  // biome-ignore lint/suspicious/noExplicitAny: needed for conditional type matching
> = Client[X][Y] extends (...args: any[]) => any
  ? ReturnType<Client[X][Y]>
  : never

function apiEffect<X extends keyof Client, Y extends keyof Client[X]>(
  section: X,
  method: Y,
  params: GetRequestParams<X, Y>
): GetReturnType<X, Y> {
  return Effect.gen(function* () {
    const { client } = yield* ApiClient
    const sectionObj = client[section]
    const methodFn = sectionObj[method]
    if (typeof methodFn !== 'function') {
      throw new Error(
        `Method ${String(section)}.${String(method)} is not a function`
      )
    }
    return yield* methodFn(params)
  }) as GetReturnType<X, Y>
}

// ReturnType instantiates the client's response-mode generic with the whole
// ResponseMode union, so the success type also carries the raw-response shapes
// we never request.
type ExcludeResponseModes<T> = Exclude<
  T,
  | readonly [unknown, HttpClientResponse.HttpClientResponse]
  | HttpClientResponse.HttpClientResponse
>

export type GetCleanSuccessType<
  X extends keyof Client,
  Y extends keyof Client[X],
> = ExcludeResponseModes<Effect.Success<GetReturnType<X, Y>>>

/**
 * Result type for API operations - Either<ApiFailure, Success>
 */
export type ApiResult<T> = Result.Result<T, ApiFailure>

/**
 * Unwrap an ApiResult, throwing if it's a Left (error)
 */
export function unwrapApiResult<T>(result: ApiResult<T>): T {
  return Result.match(result, {
    onFailure: (error) => {
      throw error
    },
    onSuccess: (value) => value,
  })
}

/**
 * Get the success value from an ApiResult, or undefined if it's a Left
 */
export function getApiResultData<T>(
  result: ApiResult<T> | undefined
): T | undefined {
  if (!result) return undefined
  return Result.match(result, {
    onFailure: () => undefined,
    onSuccess: (value) => value,
  })
}

/**
 * Run an API effect: resolves the success value, throws the typed ApiFailure.
 */
export async function apiEffectRunner<
  X extends keyof Client,
  Y extends keyof Client[X],
>(
  section: X,
  method: Y,
  params: GetRequestParams<X, Y>
): Promise<GetCleanSuccessType<X, Y>> {
  const result = await runApiEffect(section, method, params)
  return unwrapApiResult(result)
}

/**
 * Query function for a cached API read: resolves a successful `ApiResult`
 * and throws the `ApiFailure`. React Query keeps the last success in the
 * cache when a query function throws, so a failed refetch reports an error
 * instead of replacing the data. Every query on a key must fetch with this:
 * a failure that one of them resolves as data wipes the key for all of them.
 */
export async function queryApiEffect<
  X extends keyof Client,
  Y extends keyof Client[X],
>(
  section: X,
  method: Y,
  params: GetRequestParams<X, Y>
): Promise<ApiResult<GetCleanSuccessType<X, Y>>> {
  return Result.succeed(await apiEffectRunner(section, method, params))
}

/**
 * Run an API effect and return Either<ApiFailure, Success>
 */
export async function runApiEffect<
  X extends keyof Client,
  Y extends keyof Client[X],
>(
  section: X,
  method: Y,
  params: GetRequestParams<X, Y>,
  retryCount = 0
): Promise<ApiResult<GetCleanSuccessType<X, Y>>> {
  const program = apiEffect(section, method, params)

  const exit = await Effect.runPromiseExit(
    program.pipe(Effect.provide(ApiClient.layer))
  )

  return Exit.match(exit, {
    onSuccess: (value) => Result.succeed(value as GetCleanSuccessType<X, Y>),
    onFailure: (cause) => {
      const apiError = extractApiFailureFromCause(cause)

      // Check for 401 and attempt token refresh
      if (isUnauthorizedError(apiError) && retryCount === 0) {
        return handleTokenRefreshAndRetry(section, method, params)
      }

      return Result.fail(apiError)
    },
  })
}

/**
 * Handle token refresh and retry the original request
 */
async function handleTokenRefreshAndRetry<
  X extends keyof Client,
  Y extends keyof Client[X],
>(
  section: X,
  method: Y,
  params: GetRequestParams<X, Y>
): Promise<ApiResult<GetCleanSuccessType<X, Y>>> {
  const refreshExit = await Effect.runPromiseExit(refreshAccessToken)

  return Exit.match(refreshExit, {
    onSuccess: () => runApiEffect(section, method, params, 1),
    onFailure: (cause) => {
      const error = Cause.findErrorOption(cause)
      const isAuthFailure = pipe(
        error,
        Option.map((e) => isUnauthorizedError(e)),
        Option.getOrElse(() => false)
      )

      if (isAuthFailure && onAuthFailure) {
        // Only trigger logout on actual auth failures, not network errors
        trackForcedLogout('refresh_rejected', {
          message: pipe(
            error,
            Option.map(extractErrorMessage),
            Option.getOrElse(() => 'unknown')
          ),
        })
        onAuthFailure()
      }

      return Result.fail(
        pipe(
          error,
          Option.getOrElse(
            () =>
              new UnauthorizedError({
                message: 'Session expired. Please log in again.',
              })
          )
        )
      )
    },
  })
}

export function useEffectQuery<
  X extends keyof Client,
  Y extends keyof Client[X],
>(
  section: X,
  method: Y,
  params: GetRequestParams<X, Y>,
  useQueryParams?: Omit<
    UseQueryOptions<ApiResult<GetCleanSuccessType<X, Y>>, ApiFailure>,
    'queryKey' | 'queryFn'
  >
) {
  const query = useQuery<ApiResult<GetCleanSuccessType<X, Y>>, ApiFailure>({
    queryKey: effectQueryKey(section, method, params),
    queryFn: () => queryApiEffect(section, method, params),
    // A failure used to resolve as data, so it never retried. Keep that.
    retry: false,
    ...useQueryParams,
  })

  // React Query clears the error when a fetch succeeds, so this is the
  // failure of the last fetch. The data is still the last success.
  const failure = Option.fromNullishOr(query.error)
  const result: ApiResult<GetCleanSuccessType<X, Y>> | undefined = Option.match(
    failure,
    {
      onNone: () => query.data,
      onSome: (error) => Result.fail(error),
    }
  )

  return {
    ...query,
    // The last success, kept when a refetch fails
    data: getApiResultData(query.data),
    // The outcome of the last fetch, for typed error handling
    result,
    apiError: Option.getOrUndefined(failure),
    isApiError: Option.isSome(failure),
  }
}

export function useEffectMutation<
  X extends keyof Client,
  Y extends keyof Client[X],
  TContext = unknown,
>(
  section: X,
  method: Y,
  useMutationParams?: Omit<
    UseMutationOptions<
      GetCleanSuccessType<X, Y>,
      ApiFailure,
      GetRequestParams<X, Y>,
      TContext
    >,
    'mutationFn'
  >
): UseMutationResult<
  GetCleanSuccessType<X, Y>,
  ApiFailure,
  GetRequestParams<X, Y>,
  TContext
> {
  return useMutation({
    mutationFn: (params: GetRequestParams<X, Y>) =>
      apiEffectRunner(section, method, params),
    ...useMutationParams,
  })
}
