import {
  type ResourceName,
  resourceScope,
  routeResource,
} from '@lily/mcp/resources/registry'
import { TOOL_SCOPES, type ToolName } from '@lily/mcp/tools/scopes'
import { SCOPES_SUPPORTED, type Scope } from '@lily/shared/auth'
import {
  Array,
  Data,
  Match,
  Option,
  Predicate,
  pipe,
  Record,
  Result,
  Schema,
  String,
} from 'effect'

/** What one JSON-RPC message asks for, as far as authorization goes. */
export type Target = Data.TaggedEnum<{
  /** Needs a valid token and no scope: `initialize`, `tools/list`, a notification, a name the server does not know. */
  Open: Record<never, never>
  Tool: { readonly name: ToolName; readonly scope: Scope }
  Resource: { readonly name: ResourceName; readonly scope: Scope }
}>
export const Target = Data.taggedEnum<Target>()

export type TokenState = Data.TaggedEnum<{
  Missing: Record<never, never>
  /** Never issued, revoked, or replaced by a refresh. */
  Unknown: Record<never, never>
  Expired: Record<never, never>
  /** The token is valid and the server holds no API credentials for its connection. */
  NoApiSession: Record<never, never>
  /** The token is valid and the API refused to renew the user's API credentials. */
  ApiSessionEnded: Record<never, never>
  /**
   * `scopes` are the ones the token was granted. `usable` are those the API
   * session of its connection also carries, which a call can use. A later
   * authorization of the same client may have narrowed that session.
   */
  Valid: {
    readonly scopes: ReadonlyArray<string>
    readonly usable: ReadonlyArray<string>
  }
}>
export const TokenState = Data.taggedEnum<TokenState>()

/**
 * ChatGPT reads a scope challenge from the tool result. Every other client
 * reads it from the HTTP response, as the MCP authorization spec says.
 */
export type ClientKind = 'standard' | 'chatgpt'

export type InvalidToken = Exclude<TokenState, { readonly _tag: 'Valid' }>

const INVALID_TOKEN_CAUSES = {
  Unknown: 'The access token is unknown or was revoked.',
  Expired: 'The access token expired.',
  NoApiSession: 'This connection has no Lily session. Sign in again.',
  ApiSessionEnded:
    'The Lily session behind this connection ended. Sign in again.',
} as const satisfies Record<Exclude<InvalidToken['_tag'], 'Missing'>, string>

interface ScopeChallenge {
  /** Every scope the connection needs after the step-up: the granted ones and the missing ones. */
  readonly scope: ReadonlyArray<Scope>
  readonly description: string
}

export type Decision = Data.TaggedEnum<{
  Allow: Record<never, never>
  /** `description` is absent when the request carries no token (RFC 6750 §3.1). */
  Challenge401: { readonly description: Option.Option<string> }
  Challenge403: ScopeChallenge
  /** The 403 challenge, carried by a tool result in `_meta["mcp/www_authenticate"]`. */
  MetaChallenge: ScopeChallenge
}>
export const Decision = Data.taggedEnum<Decision>()

const isChatGptHost = (hostname: string) =>
  hostname === 'chatgpt.com' || pipe(hostname, String.endsWith('.chatgpt.com'))

export const clientKindOf = (
  redirectUris: ReadonlyArray<string>
): ClientKind =>
  Array.some(
    redirectUris,
    (uri) => URL.canParse(uri) && isChatGptHost(new URL(uri).hostname)
  )
    ? 'chatgpt'
    : 'standard'

const stringField = (value: unknown, field: string): Option.Option<string> =>
  Predicate.hasProperty(value, field) && Predicate.isString(value[field])
    ? Option.some(value[field])
    : Option.none()

const paramsOf = (message: unknown): unknown =>
  Predicate.hasProperty(message, 'params') ? message.params : undefined

const toolTarget = (message: unknown): Option.Option<Target> =>
  pipe(
    stringField(paramsOf(message), 'name'),
    Option.flatMap((called) =>
      Array.findFirst(
        Record.toEntries(TOOL_SCOPES),
        ([name]) => name === called
      )
    ),
    Option.map(([name, scope]) => Target.Tool({ name, scope }))
  )

/** What reading a registered resource asks for. Its scope comes from the registry. */
export const resourceTarget = (name: ResourceName): Target =>
  Option.match(resourceScope(name), {
    onNone: () => Target.Open(),
    onSome: (scope) => Target.Resource({ name, scope }),
  })

const readTarget = (message: unknown): Option.Option<Target> =>
  pipe(
    stringField(paramsOf(message), 'uri'),
    Option.flatMap(routeResource),
    Option.map(({ name }) => resourceTarget(name))
  )

const targetOf = (message: unknown): Target =>
  pipe(
    stringField(message, 'method'),
    Option.flatMap((method) =>
      Match.value(method).pipe(
        Match.when('tools/call', () => toolTarget(message)),
        Match.when('resources/read', () => readTarget(message)),
        Match.orElse(() => Option.none())
      )
    ),
    Option.getOrElse(() => Target.Open())
  )

/** The targets of a JSON-RPC body: one message, or every message of a batch. */
export const targetsOf = (body: unknown): ReadonlyArray<Target> =>
  Array.isArray(body) ? Array.map(body, targetOf) : [targetOf(body)]

const scopeChallenge = (
  subject: string,
  needed: Scope,
  granted: ReadonlyArray<string>
): ScopeChallenge => ({
  scope: Array.filter(
    SCOPES_SUPPORTED,
    (scope) => scope === needed || Array.contains(granted, scope)
  ),
  description: Array.contains(granted, needed)
    ? `${subject} needs the ${needed} scope, which the Lily session of this connection does not carry.`
    : `${subject} needs the ${needed} scope, which this connection was not granted.`,
})

/** The 401 of a request whose token cannot be used. */
export const unauthorized = (token: InvalidToken) =>
  Decision.Challenge401({
    description:
      token._tag === 'Missing'
        ? Option.none()
        : Option.some(INVALID_TOKEN_CAUSES[token._tag]),
  })

const decideScoped = (
  subject: string,
  needed: Scope,
  token: TokenState,
  refuse: (challenge: ScopeChallenge) => Decision
): Decision =>
  Match.value(token).pipe(
    Match.tag(
      'Missing',
      'Unknown',
      'Expired',
      'NoApiSession',
      'ApiSessionEnded',
      unauthorized
    ),
    Match.tag('Valid', ({ scopes, usable }) =>
      Array.contains(usable, needed)
        ? Decision.Allow()
        : refuse(scopeChallenge(subject, needed, scopes))
    ),
    Match.exhaustive
  )

/**
 * The one place that decides what a message gets. A resource read has no
 * tool result to carry a challenge, so it gets the HTTP 403 from every
 * client.
 */
export const decide = (
  target: Target,
  token: TokenState,
  clientKind: ClientKind
): Decision =>
  Match.value(target).pipe(
    Match.tag('Open', () =>
      Match.value(token).pipe(
        Match.tag('Missing', 'Unknown', 'Expired', unauthorized),
        Match.tag('NoApiSession', 'ApiSessionEnded', 'Valid', () =>
          Decision.Allow()
        ),
        Match.exhaustive
      )
    ),
    Match.tag('Tool', ({ name, scope }) =>
      decideScoped(
        `The ${name} tool`,
        scope,
        token,
        clientKind === 'chatgpt'
          ? Decision.MetaChallenge
          : Decision.Challenge403
      )
    ),
    Match.tag('Resource', ({ name, scope }) =>
      decideScoped(`The ${name} resource`, scope, token, Decision.Challenge403)
    ),
    Match.exhaustive
  )

export type Refusal = Exclude<Decision, { readonly _tag: 'Allow' }>

export type HttpChallenge = Extract<
  Decision,
  { readonly _tag: 'Challenge401' | 'Challenge403' }
>

/**
 * The HTTP answer to a whole request, when one of its messages is refused
 * over HTTP. A 401 wins. Several 403 merge into one whose scope covers the
 * batch, so one new authorization is enough.
 */
export const httpChallengeOf = (
  decisions: ReadonlyArray<Decision>
): Option.Option<HttpChallenge> => {
  const unauthorized = Array.findFirst(decisions, Decision.$is('Challenge401'))
  const forbidden = Array.filter(decisions, Decision.$is('Challenge403'))
  return pipe(
    unauthorized,
    Option.orElse(() =>
      pipe(
        Array.head(forbidden),
        Option.map(({ description }) =>
          Decision.Challenge403({
            description,
            scope: Array.filter(SCOPES_SUPPORTED, (scope) =>
              Array.some(forbidden, (f) => Array.contains(f.scope, scope))
            ),
          })
        )
      )
    )
  )
}

/** The server built a challenge that is not a legal header value. */
export class MalformedChallenge extends Schema.TaggedError<
  MalformedChallenge,
  { readonly brand: unique symbol }
>()('MalformedChallenge', { parameter: Schema.String }) {}

// RFC 6750 §3 allows %x20-21 / %x23-5B / %x5D-7E between the quotes. A
// header value outside it, such as a line break, makes the HTTP server throw
// while it writes the response, and the request then gets no answer.
const isQuotable = Schema.is(
  Schema.String.check(Schema.isPattern(/^[\x20\x21\x23-\x5B\x5D-\x7E]*$/))
)

const quoted = (
  parameter: string,
  value: string
): Result.Result<string, MalformedChallenge> =>
  isQuotable(value)
    ? Result.succeed(`${parameter}="${value}"`)
    : Result.fail(new MalformedChallenge({ parameter }))

/** The `WWW-Authenticate` value of a challenge (RFC 6750 §3, RFC 9728 §5.1). */
export const wwwAuthenticate = (
  challenge: Refusal,
  resourceMetadataUrl: string
): Result.Result<string, MalformedChallenge> => {
  const params: ReadonlyArray<Result.Result<string, MalformedChallenge>> =
    Match.value(challenge).pipe(
      Match.tag('Challenge401', ({ description }) =>
        Option.match(description, {
          onNone: () => [],
          onSome: (text) => [
            quoted('error', 'invalid_token'),
            quoted('error_description', text),
          ],
        })
      ),
      Match.tag('Challenge403', 'MetaChallenge', ({ description, scope }) => [
        quoted('error', 'insufficient_scope'),
        quoted('error_description', description),
        quoted('scope', Array.join(scope, ' ')),
      ]),
      Match.exhaustive
    )
  return pipe(
    Result.all([...params, quoted('resource_metadata', resourceMetadataUrl)]),
    Result.map((all) => `Bearer ${Array.join(all, ', ')}`)
  )
}

/** What the model reads when a call is refused inside a tool result. */
export const refusalText = (refusal: Refusal): string =>
  Match.value(refusal).pipe(
    Match.tag('Challenge401', ({ description }) =>
      Option.getOrElse(description, () => 'Authentication required.')
    ),
    Match.tag(
      'Challenge403',
      'MetaChallenge',
      ({ description }) => `${description} Reconnect Lily to grant it.`
    ),
    Match.exhaustive
  )

export const protectedResourceMetadataUrl = (serverUrl: string) =>
  `${serverUrl}/.well-known/oauth-protected-resource`
