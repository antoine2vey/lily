import { resourceScope } from '@lily/mcp/resources/scopes'
import { TOOL_SCOPES } from '@lily/mcp/tools/scopes'
import { SCOPES_SUPPORTED, type Scope } from '@lily/shared/auth'
import {
  Array,
  Data,
  Match,
  Option,
  Predicate,
  pipe,
  Record,
  String,
} from 'effect'

/** What one JSON-RPC message asks for, as far as authorization goes. */
export type Target = Data.TaggedEnum<{
  /** Needs a valid token and no scope: `initialize`, `tools/list`, a notification, a name the server does not know. */
  Open: Record<never, never>
  Tool: { readonly name: string; readonly scope: Scope }
  Resource: { readonly uri: string; readonly scope: Scope }
}>
export const Target = Data.taggedEnum<Target>()

export type TokenState = Data.TaggedEnum<{
  Missing: Record<never, never>
  /** Never issued, revoked, or replaced by a refresh. */
  Unknown: Record<never, never>
  Expired: Record<never, never>
  /** The token is valid and the server holds no API credentials for its user. */
  NoApiSession: Record<never, never>
  /** The token is valid and the API refused to renew the user's API credentials. */
  ApiSessionEnded: Record<never, never>
  Valid: { readonly scopes: ReadonlyArray<string> }
}>
export const TokenState = Data.taggedEnum<TokenState>()

/**
 * ChatGPT reads a scope challenge from the tool result. Every other client
 * reads it from the HTTP response, as the MCP authorization spec says.
 */
export type ClientKind = 'standard' | 'chatgpt'

const INVALID_TOKEN_CAUSES = {
  Unknown: 'The access token is unknown or was revoked.',
  Expired: 'The access token expired.',
  NoApiSession: 'This connection has no Lily session. Sign in again.',
  ApiSessionEnded:
    'The Lily session behind this connection ended. Sign in again.',
} as const satisfies Partial<Record<TokenState['_tag'], string>>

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
    Option.flatMap((name) =>
      pipe(
        Record.get<string, Scope>(TOOL_SCOPES, name),
        Option.map((scope) => Target.Tool({ name, scope }))
      )
    )
  )

const resourceTarget = (message: unknown): Option.Option<Target> =>
  pipe(
    stringField(paramsOf(message), 'uri'),
    Option.flatMap((uri) =>
      pipe(
        resourceScope(uri),
        Option.map((scope) => Target.Resource({ uri, scope }))
      )
    )
  )

const targetOf = (message: unknown): Target =>
  pipe(
    stringField(message, 'method'),
    Option.flatMap((method) =>
      Match.value(method).pipe(
        Match.when('tools/call', () => toolTarget(message)),
        Match.when('resources/read', () => resourceTarget(message)),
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
  description: `${subject} needs the ${needed} scope, which this connection was not granted.`,
})

const decideScoped = (
  subject: string,
  needed: Scope,
  token: TokenState,
  refuse: (challenge: ScopeChallenge) => Decision
): Decision =>
  Match.value(token).pipe(
    Match.tag('Missing', () =>
      Decision.Challenge401({ description: Option.none() })
    ),
    Match.tag('Unknown', 'Expired', 'NoApiSession', 'ApiSessionEnded', (t) =>
      Decision.Challenge401({
        description: Option.some(INVALID_TOKEN_CAUSES[t._tag]),
      })
    ),
    Match.tag('Valid', ({ scopes }) =>
      Array.contains(scopes, needed)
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
        Match.tag('Missing', () =>
          Decision.Challenge401({ description: Option.none() })
        ),
        Match.tag('Unknown', 'Expired', (t) =>
          Decision.Challenge401({
            description: Option.some(INVALID_TOKEN_CAUSES[t._tag]),
          })
        ),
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
    Match.tag('Resource', ({ uri, scope }) =>
      decideScoped(`The resource ${uri}`, scope, token, Decision.Challenge403)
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

const quoted = (name: string, value: string) => `${name}="${value}"`

/** The `WWW-Authenticate` value of a challenge (RFC 6750 §3, RFC 9728 §5.1). */
export const wwwAuthenticate = (
  challenge: Refusal,
  resourceMetadataUrl: string
): string => {
  const params = Match.value(challenge).pipe(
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
  return `Bearer ${Array.join(
    [...params, quoted('resource_metadata', resourceMetadataUrl)],
    ', '
  )}`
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
