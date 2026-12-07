import { Effect, Option, pipe } from 'effect'
import { HttpBody, HttpServerError, HttpServerResponse } from 'effect/http'

export const PROBLEM_CONTENT_TYPE = 'application/problem+json'

interface ProblemKind {
  readonly status: number
  readonly title: string
  readonly detail: string
  readonly hint: (serverUrl: string) => string
}

// RFC 9457 §4.2.1: with the type `about:blank`, the title is the registered HTTP status phrase.
export const PROBLEMS = {
  bad_request: {
    status: 400,
    title: 'Bad Request',
    detail: 'The server could not read the request.',
    hint: (serverUrl) => `Check the request against ${serverUrl}/openapi.json.`,
  },
  unauthorized: {
    status: 401,
    title: 'Unauthorized',
    detail:
      'This endpoint needs an OAuth 2.1 access token in the Authorization header.',
    hint: (serverUrl) =>
      `Read ${serverUrl}/.well-known/oauth-protected-resource, then get a token as https://withlily.app/auth.md describes.`,
  },
  invalid_token: {
    status: 401,
    title: 'Unauthorized',
    detail:
      'The access token is unknown, expired or revoked, or the Lily session behind it ended.',
    hint: () =>
      'Refresh the token once. If the server still answers 401, send the user through the OAuth flow again. The error_description of WWW-Authenticate names the cause.',
  },
  forbidden: {
    status: 403,
    title: 'Forbidden',
    detail: 'The server does not accept requests from this Origin.',
    hint: () =>
      'The server refuses browser requests from origins outside its allowlist. Clients outside a browser are not affected.',
  },
  insufficient_scope: {
    status: 403,
    title: 'Forbidden',
    detail: 'The access token lacks a scope that the call needs.',
    hint: () =>
      'Authorize again with every scope in the scope parameter of WWW-Authenticate, then send the call again.',
  },
  not_found: {
    status: 404,
    title: 'Not Found',
    detail: 'No route matches this method and path.',
    hint: (serverUrl) => `${serverUrl}/openapi.json lists every route.`,
  },
  session_not_found: {
    status: 404,
    title: 'Not Found',
    detail: 'The server has no session with this Mcp-Session-Id.',
    hint: () =>
      'Start a new session: send initialize again without the Mcp-Session-Id header.',
  },
  method_not_allowed: {
    status: 405,
    title: 'Method Not Allowed',
    detail: 'This path does not accept this method.',
    hint: () => 'The Allow header lists the methods it accepts.',
  },
  not_acceptable: {
    status: 406,
    title: 'Not Acceptable',
    detail:
      'The Accept header must list application/json and text/event-stream.',
    hint: () => 'Send Accept: application/json, text/event-stream.',
  },
  unsupported_media_type: {
    status: 415,
    title: 'Unsupported Media Type',
    detail: 'The body must be application/json.',
    hint: () => 'Send Content-Type: application/json.',
  },
  too_many_requests: {
    status: 429,
    title: 'Too Many Requests',
    detail: 'This client address sent too many requests in the current window.',
    hint: () =>
      'Wait the number of seconds in Retry-After. RateLimit and RateLimit-Policy give the quota and what is left of it.',
  },
  server_error: {
    status: 500,
    title: 'Internal Server Error',
    detail: 'The server could not complete the request.',
    hint: () => 'Retry later with exponential backoff.',
  },
} as const satisfies Record<string, ProblemKind>

export type ProblemCode = keyof typeof PROBLEMS

export const problem = (serverUrl: string, code: ProblemCode) => {
  const kind: ProblemKind = PROBLEMS[code]
  return {
    type: 'about:blank',
    title: kind.title,
    status: kind.status,
    detail: kind.detail,
    code,
    hint: kind.hint(serverUrl),
  }
}

const problemBody = (serverUrl: string, code: ProblemCode) =>
  HttpBody.jsonUnsafe(problem(serverUrl, code), PROBLEM_CONTENT_TYPE)

export const problemResponse = (
  serverUrl: string,
  code: ProblemCode,
  headers?: Record<string, string>
) =>
  HttpServerResponse.setBody(
    HttpServerResponse.empty({ status: PROBLEMS[code].status, headers }),
    problemBody(serverUrl, code)
  )

// The bearer guard and the MCP transport answer these statuses without a body. The transport's
// only empty 404 is for an Mcp-Session-Id it does not know.
const EMPTY_RESPONSE_PROBLEMS = {
  400: 'bad_request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'session_not_found',
  405: 'method_not_allowed',
  406: 'not_acceptable',
  415: 'unsupported_media_type',
  429: 'too_many_requests',
  500: 'server_error',
} as const satisfies Record<number, ProblemCode>

const emptyResponseProblem = (status: number) =>
  Option.liftPredicate(
    status,
    (s): s is keyof typeof EMPTY_RESPONSE_PROBLEMS =>
      s in EMPTY_RESPONSE_PROBLEMS
  ).pipe(Option.map((s) => EMPTY_RESPONSE_PROBLEMS[s]))

const REQUEST_ERROR_PROBLEMS = {
  RouteNotFound: 'not_found',
  RequestParseError: 'bad_request',
} as const satisfies Record<string, ProblemCode>

type RequestError = HttpServerError.HttpServerError & {
  readonly reason: { readonly _tag: keyof typeof REQUEST_ERROR_PROBLEMS }
}

const isRequestError = (error: unknown): error is RequestError =>
  HttpServerError.isHttpServerError(error) &&
  error.reason._tag in REQUEST_ERROR_PROBLEMS

export const makeProblemDetailsMiddleware =
  (serverUrl: string) =>
  <E, R>(app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
    app.pipe(
      Effect.catchIf(
        (error): error is E & RequestError => isRequestError(error),
        (error) =>
          Effect.succeed(
            problemResponse(
              serverUrl,
              REQUEST_ERROR_PROBLEMS[error.reason._tag]
            )
          )
      ),
      Effect.map((response) =>
        response.body._tag !== 'Empty'
          ? response
          : pipe(
              emptyResponseProblem(response.status),
              Option.match({
                onNone: () => response,
                onSome: (code) =>
                  HttpServerResponse.setBody(
                    response,
                    problemBody(serverUrl, code)
                  ),
              })
            )
      )
    )
