import net from 'node:net'
import { bareHostname } from '@lily/mcp/pinned-https'
import {
  Array,
  Config,
  Option,
  pipe,
  Schema,
  SchemaTransformation,
  String,
} from 'effect'

const stripTrailingSlash = (s: string) =>
  pipe(s, String.endsWith('/')) ? s.slice(0, -1) : s

export const McpPort = Config.Int('MCP_PORT').pipe(Config.withDefault(3001))

export const McpServerUrl = Config.NonEmptyString('MCP_SERVER_URL').pipe(
  Config.withDefault('http://localhost:3001'),
  Config.map(stripTrailingSlash)
)

export const McpAllowedOrigins = Config.String('MCP_ALLOWED_ORIGINS').pipe(
  Config.map(String.split(',')),
  Config.map(Array.map(String.trim)),
  Config.map(Array.filter(String.isNonEmpty)),
  Config.withDefault([] as readonly string[])
)

const HOST_CHARACTERS = /^[a-z0-9.-]+(:[0-9]+)?$/

/**
 * An entry is a DNS name as `URL.host` writes it: lower case, and with a
 * port only when it is not 443. `files.example` admits port 443 alone,
 * `localhost:8443` admits port 8443 alone, and neither admits a subdomain.
 */
const isFileHost = (entry: string) => {
  if (
    !String.match(HOST_CHARACTERS)(entry).pipe(Option.isSome) ||
    !URL.canParse(`https://${entry}/`)
  ) {
    return false
  }
  const url = new URL(`https://${entry}/`)
  return url.host === entry && net.isIP(bareHostname(url)) === 0
}

const FileHost = Schema.String.check(
  Schema.makeFilter(isFileHost, {
    message:
      'Expected a lower-case host name, with a port only when it is not 443, and no IP address',
  })
)

const HostList = Schema.String.pipe(
  Schema.decodeTo(
    Schema.Array(Schema.String),
    SchemaTransformation.transform({
      decode: (list: string): ReadonlyArray<string> =>
        pipe(
          String.split(list, ','),
          Array.map(String.trim),
          Array.filter(String.isNonEmpty)
        ),
      encode: Array.join(','),
    })
  ),
  Schema.decodeTo(Schema.Array(FileHost))
)

/**
 * The hosts `identify_plant` downloads a file from, compared with the
 * `URL.host` of its `download_url`. Empty, the default, refuses every host.
 * A malformed entry stops the server at startup instead of never matching.
 */
export const McpFileHostAllowlist = Config.schema(
  HostList,
  'MCP_FILE_HOST_ALLOWLIST'
).pipe(Config.withDefault([] as ReadonlyArray<string>))

/**
 * Lets an allowlisted host resolve to a loopback or private address, as a
 * local HTTPS host does in a lane. The server refuses to start with it when
 * `NODE_ENV` is `production`.
 */
export const McpFileAllowPrivateAddresses = Config.Boolean(
  'MCP_FILE_ALLOW_PRIVATE_ADDRESSES'
).pipe(Config.withDefault(false))
