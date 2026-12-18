import { OAuthError, OAuthService } from '@lily/mcp/auth/oauth-service'
import { canonicalResource, parseUrl } from '@lily/mcp/auth/resource'
import { grantScopes } from '@lily/mcp/auth/scopes'
import { McpServerUrl } from '@lily/mcp/config'
import type { Scope } from '@lily/shared/auth'
import { Array, Effect, Option, pipe } from 'effect'
import { HttpServerRequest } from 'effect/http'

export interface AuthorizationRequest {
  readonly clientId: string
  readonly redirectUri: string
  readonly codeChallenge: string
  readonly scopes: Array.NonEmptyReadonlyArray<Scope>
  readonly state?: string
  readonly resource?: string
}

const reject = (error: string, description: string) =>
  new OAuthError({ error, error_description: description })

const acceptedResource = (serverUrl: string, sent: string) =>
  Option.match(canonicalResource(serverUrl, sent), {
    onSome: Effect.succeed,
    onNone: () =>
      Effect.logWarning(
        'Refused an authorization request for another resource'
      ).pipe(
        Effect.annotateLogs({
          host: Option.getOrNull(Option.map(parseUrl(sent), (url) => url.host)),
        }),
        Effect.andThen(
          Effect.fail(
            reject('invalid_target', 'The resource is not this server')
          )
        )
      ),
  })

/** RFC 6749 §3.1: a request parameter MUST NOT be sent more than once. */
export const refuseRepeated = (
  params: URLSearchParams,
  names: ReadonlyArray<string>
) =>
  Option.match(
    Array.findFirst(names, (name) => params.getAll(name).length > 1),
    {
      onNone: () => Effect.void,
      onSome: (name) =>
        Effect.fail(
          reject('invalid_request', `${name} was sent more than once`)
        ),
    }
  )

/**
 * Validates the OAuth authorization parameters a client sent, before any
 * side effect (consent page, email, magic link, authorization code) depends
 * on them.
 */
export const parseAuthorizationRequest = (params: URLSearchParams) =>
  Effect.gen(function* () {
    const oauthService = yield* OAuthService
    const requester = yield* HttpServerRequest.HttpServerRequest

    yield* refuseRepeated(params, [
      'client_id',
      'redirect_uri',
      'response_type',
      'code_challenge',
      'code_challenge_method',
      'scope',
      'state',
    ])

    const clientId = params.get('client_id')
    if (!clientId) {
      return yield* reject('invalid_request', 'Missing client_id')
    }

    const client = yield* oauthService.getClient(clientId, requester).pipe(
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.fail(reject('invalid_client', 'Unknown client')),
          onSome: Effect.succeed,
        })
      )
    )

    const redirectUri = params.get('redirect_uri')
    const codeChallenge = params.get('code_challenge')
    if (!redirectUri || !codeChallenge) {
      return yield* reject(
        'invalid_request',
        'Missing redirect_uri or code_challenge'
      )
    }

    if (!Array.contains(client.redirect_uris, redirectUri)) {
      return yield* reject(
        'invalid_request',
        'redirect_uri does not match registered URIs'
      )
    }

    const responseType = params.get('response_type')
    if (responseType === null) {
      return yield* reject('invalid_request', 'Missing response_type')
    }
    if (responseType !== 'code') {
      return yield* reject(
        'unsupported_response_type',
        'Only the code response_type is supported'
      )
    }

    const codeChallengeMethod = pipe(
      Option.fromNullishOr(params.get('code_challenge_method')),
      Option.getOrElse(() => 'S256')
    )
    if (codeChallengeMethod !== 'S256') {
      return yield* reject(
        'invalid_request',
        'Only S256 code_challenge_method is supported'
      )
    }

    const scopes = yield* Effect.fromOption(
      grantScopes(params.get('scope')),
      () => reject('invalid_scope', 'Unsupported scope requested')
    )

    const state = params.get('state')
    const serverUrl = yield* McpServerUrl
    const resources = yield* Effect.forEach(params.getAll('resource'), (sent) =>
      acceptedResource(serverUrl, sent)
    )

    const request: AuthorizationRequest = {
      clientId,
      redirectUri,
      codeChallenge,
      scopes,
      ...(state != null ? { state } : {}),
      ...Option.match(Array.head(resources), {
        onNone: () => ({}),
        onSome: (resource) => ({ resource }),
      }),
    }
    return request
  })
