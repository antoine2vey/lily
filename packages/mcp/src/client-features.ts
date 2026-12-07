import {
  Array,
  Context,
  String as EffectString,
  Option,
  pipe,
  Record,
} from 'effect'
import type { McpSchema } from 'effect/ai'

/**
 * What an AI client can do beyond the protocol. `fileLinks`: the client turns
 * a file the user attached into an https `download_url` it passes in a file
 * parameter.
 */
export type ClientFeature = 'fileLinks'

/** What a client sent at `initialize`. */
export type Client = {
  readonly clientInfo?: McpSchema.Implementation | undefined
  readonly capabilities: McpSchema.ClientCapabilities
}

const nameMatches = (pattern: RegExp) => (client: Client) =>
  pipe(
    Option.fromNullishOr(client.clientInfo),
    Option.exists(({ name }) => pattern.test(name))
  )

/** The only code that reads which client a session is. */
const FEATURE_DETECTORS: Record<ClientFeature, (client: Client) => boolean> = {
  // ChatGPT advertises no capability for file parameters, so its name, such
  // as `openai-mcp` or `ChatGPT`, is the only signal.
  fileLinks: nameMatches(/openai|chatgpt/i),
}

export const featuresOf = (client: Client): ReadonlyArray<ClientFeature> =>
  Array.filter(Record.keys(FEATURE_DETECTORS), (feature) =>
    FEATURE_DETECTORS[feature](client)
  )

/** True when the client has every feature in `required`. */
export const hasFeatures =
  (required: ReadonlyArray<ClientFeature>) => (client: Client) =>
    Array.every(required, (feature) => FEATURE_DETECTORS[feature](client))

/**
 * The client features a tool needs. `tools/list` shows the tool only to a
 * session whose client has all of them.
 */
export class RequiresFeatures extends Context.Service<
  RequiresFeatures,
  ReadonlyArray<ClientFeature>
>()('@lily/mcp/RequiresFeatures') {}

const MAX_LOGGED_LENGTH = 64

// The client names itself, so its text is bounded and stripped to a safe
// charset before it reaches a log line.
const loggable = (text: string) =>
  pipe(
    text,
    EffectString.replaceAll(/[^A-Za-z0-9._-]/g, ''),
    EffectString.slice(0, MAX_LOGGED_LENGTH)
  )

/** `client=<name>/<version> features=<list or none>`, for a log line. */
export const clientForLog = (client: Client) => {
  const named = Option.match(Option.fromNullishOr(client.clientInfo), {
    onNone: () => 'unknown',
    onSome: ({ name, version }) => `${loggable(name)}/${loggable(version)}`,
  })
  const features = Array.match(featuresOf(client), {
    onEmpty: () => 'none',
    onNonEmpty: Array.join(','),
  })
  return `client=${named} features=${features}`
}
