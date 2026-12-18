import net from 'node:net'
import {
  Array,
  Config,
  Match,
  Option,
  pipe,
  Schema,
  SchemaTransformation,
  String,
} from 'effect'

export const McpPort = Config.Int('MCP_PORT').pipe(Config.withDefault(3001))

const refusedIf = (refused: boolean, why: string) =>
  refused ? Option.some(why) : Option.none()

const ORIGIN_CHECKS: ReadonlyArray<(url: URL) => Option.Option<string>> = [
  ({ protocol }) =>
    refusedIf(
      protocol !== 'http:' && protocol !== 'https:',
      `has the protocol ${protocol}`
    ),
  ({ username, password }) =>
    refusedIf(username !== '' || password !== '', 'has credentials'),
  ({ pathname }) => refusedIf(pathname !== '/', 'has a path'),
  ({ search }) => refusedIf(search !== '', 'has a query'),
  ({ hash }) => refusedIf(hash !== '', 'has a fragment'),
]

const ServerOrigin = Schema.URLFromString.check(
  Schema.makeFilter((url) =>
    Option.match(
      Array.findFirst(ORIGIN_CHECKS, (check) => check(url)),
      {
        onNone: () => true,
        onSome: (why) =>
          `MCP_SERVER_URL ${why}. Write an http or https origin such as https://mcp.example, with no path, query, fragment or credentials.`,
      }
    )
  )
).pipe(
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transform({
      decode: (url) => url.origin,
      encode: (origin) => new URL(origin),
    })
  )
)

/**
 * The origin clients reach this server at, in ASCII and without a trailing
 * slash. Routes are absolute, so a value with a path, a query, a fragment or
 * credentials is refused.
 */
export const McpServerUrl = Config.schema(ServerOrigin, 'MCP_SERVER_URL').pipe(
  Config.withDefault('http://localhost:3001')
)

export const McpAllowedOrigins = Config.String('MCP_ALLOWED_ORIGINS').pipe(
  Config.map(String.split(',')),
  Config.map(Array.map(String.trim)),
  Config.map(Array.filter(String.isNonEmpty)),
  Config.withDefault([] as readonly string[])
)

const FILE_HOST = /^(?<name>[a-z0-9.-]+)(?::(?<port>[0-9]+))?$/

// A DNS label: 1 to 63 letters, digits or hyphens, with no hyphen at either end.
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

interface FileHostParts {
  readonly entry: string
  readonly name: string
  readonly port: Option.Option<string>
}

const labelRefusal = (label: string) =>
  Match.value(label).pipe(
    Match.when(
      String.isEmpty,
      () => 'has an empty label, from a leading, trailing or doubled dot'
    ),
    Match.when(
      (text) => text.length > 63,
      (text) =>
        `has a label of ${text.length} characters, over the 63 a DNS label can have`
    ),
    Match.orElse(
      (text) => `has the label "${text}", which starts or ends with a hyphen`
    )
  )

// Each check names what is wrong with the entry, so only an entry that no
// URL host can equal is told it can never match.
const FILE_HOST_CHECKS: ReadonlyArray<
  (parts: FileHostParts) => Option.Option<string>
> = [
  ({ name }) =>
    refusedIf(
      net.isIP(name) !== 0,
      'is an IP address, and Lily downloads only from a DNS name'
    ),
  ({ name }) =>
    Option.map(
      Array.findFirst(String.split(name, '.'), (label) =>
        Option.isNone(String.match(LABEL)(label))
      ),
      labelRefusal
    ),
  ({ port }) =>
    Option.flatMap(port, (text) =>
      refusedIf(
        text === '0' || Number(text) > 65535,
        `has port ${text}, and a download uses a port from 1 to 65535`
      )
    ),
  ({ entry }) =>
    refusedIf(
      !URL.canParse(`https://${entry}/`),
      'is not a host a URL can have'
    ),
  ({ entry }) => {
    const { host } = new URL(`https://${entry}/`)
    return refusedIf(
      host !== entry,
      `can never match a download URL, which writes this host as "${host}"`
    )
  },
]

/**
 * Why `entry` is refused, or none when it is a DNS name as `URL.host` writes
 * it: lower case, and with a port only when it is not 443. `files.example`
 * admits port 443 alone, `localhost:8443` admits port 8443 alone, and
 * neither admits a subdomain.
 */
const fileHostRefusal = (entry: string): Option.Option<string> =>
  Option.match(
    Option.flatMap(String.match(FILE_HOST)(entry), (match) =>
      Option.fromNullishOr(match.groups)
    ),
    {
      onNone: () =>
        Option.some(
          'is not lower-case letters, digits, hyphens and dots with an optional :port'
        ),
      onSome: ({ name = '', port }) =>
        Array.findFirst(FILE_HOST_CHECKS, (check) =>
          check({ entry, name, port: Option.fromNullishOr(port) })
        ),
    }
  )

const FileHost = Schema.String.check(
  Schema.makeFilter((entry) =>
    Option.match(fileHostRefusal(entry), {
      onNone: () => true,
      onSome: (why) =>
        `MCP_FILE_HOST_ALLOWLIST entry "${entry}" ${why}. Write a lower-case DNS name such as files.example, with a port from 1 to 65535 only when it is not 443, and no IP address, wildcard, scheme or path.`,
    })
  )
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
 * local HTTPS host does in a lane. The server refuses to start with it
 * unless `LocalOnlyAllowed`.
 */
export const McpFileAllowPrivateAddresses = Config.Boolean(
  'MCP_FILE_ALLOW_PRIVATE_ADDRESSES'
).pipe(Config.withDefault(false))

/**
 * Whether the local-only switches may run: only when `NODE_ENV` is
 * `development`, the default, or `test`. Any other value, such as `prod`,
 * refuses them.
 */
export const LocalOnlyAllowed = Config.String('NODE_ENV').pipe(
  Config.withDefault('development'),
  Config.map((env) => env === 'development' || env === 'test')
)
