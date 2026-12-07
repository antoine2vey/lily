// biome-ignore-all lint/suspicious/noTemplateCurlyInString: each snippet is source text with its own ${}, not a template.
import { api, ENDPOINT_SCOPES_TEST, MCP, type Mutant, TOOLS } from './mutant'

const SRC = 'packages/mcp/src'
const DOWNLOAD = `${SRC}/file-download.ts`
const CONFIG = `${SRC}/config.ts`
const CLIENT = `${SRC}/api-client.ts`
const IDENTIFY = `${TOOLS}/identify-plant.ts`
const IMAGE_TYPE = 'packages/shared/src/domains/plant/image-type.ts'

export const IDENTIFY_PLANT_MUTANTS: ReadonlyArray<Mutant> = [
  {
    name: 'identify: downloads from any host',
    file: DOWNLOAD,
    from: 'if (!Array.contains(hosts, url.host)) {',
    to: 'if (false) {',
    suite: MCP,
  },
  {
    name: 'identify: allows every port of an allowlisted host',
    file: DOWNLOAD,
    from: 'if (!Array.contains(hosts, url.host)) {',
    to: 'if (!Array.contains(hosts, url.hostname)) {',
    suite: MCP,
  },
  {
    name: 'identify: allows a subdomain of an allowlisted host',
    file: DOWNLOAD,
    from: 'if (!Array.contains(hosts, url.host)) {',
    to: 'if (!Array.some(hosts, (host) => url.host.endsWith(host))) {',
    suite: MCP,
  },
  {
    name: 'identify: downloads over plain http',
    file: DOWNLOAD,
    from: "url.protocol !== 'https:' ||",
    to: "url.protocol === 'ftp:' ||",
    suite: MCP,
  },
  {
    name: 'identify: accepts a host with one public address among private ones',
    file: DOWNLOAD,
    from: '!Array.every(addresses, isPublicAddress)',
    to: '!Array.some(addresses, isPublicAddress)',
    suite: MCP,
  },
  {
    name: 'identify: ignores the lane switch for private addresses',
    file: DOWNLOAD,
    from: 'if (!allowPrivate && !Array.every(addresses, isPublicAddress)) {',
    to: 'if (!Array.every(addresses, isPublicAddress)) {',
    suite: MCP,
  },
  {
    name: 'identify: the server starts with private addresses allowed in production',
    file: DOWNLOAD,
    from: "if (allowPrivate && nodeEnv === 'production') {",
    to: 'if (false) {',
    suite: MCP,
  },
  {
    name: 'identify: reads the body of a redirect',
    file: DOWNLOAD,
    from: 'if (response.status !== 200) {',
    to: 'if (response.status >= 400) {',
    suite: MCP,
  },
  {
    name: 'identify: calls a redirect a failed status',
    file: DOWNLOAD,
    from: 'response.status >= 300 && response.status < 400',
    to: 'false',
    suite: MCP,
  },
  {
    name: 'identify: reads a body whose declared length is over the cap',
    file: DOWNLOAD,
    from: 'Option.exists(contentLength(response), (n) => n > MAX_FILE_SIZE_BYTES)',
    to: 'false',
    suite: MCP,
  },
  {
    name: 'identify: reads twice the cap',
    file: DOWNLOAD,
    from: 'if (size > MAX_FILE_SIZE_BYTES) {',
    to: 'if (size > MAX_FILE_SIZE_BYTES * 2) {',
    suite: MCP,
  },
  {
    name: 'identify: refuses a photo of exactly 10 MB',
    file: DOWNLOAD,
    from: 'if (size > MAX_FILE_SIZE_BYTES) {',
    to: 'if (size >= MAX_FILE_SIZE_BYTES) {',
    suite: MCP,
  },
  {
    name: 'identify: reads the whole body before it checks the type',
    file: DOWNLOAD,
    from: '(chunk.done || size >= SIGNATURE_BYTES)',
    to: 'chunk.done',
    suite: MCP,
  },
  {
    name: 'identify: takes any RIFF file as WebP',
    file: IMAGE_TYPE,
    from: "hasAsciiAt(bytes, 0, 'RIFF') && hasAsciiAt(bytes, 8, 'WEBP'),",
    to: "hasAsciiAt(bytes, 0, 'RIFF'),",
    suite: MCP,
  },
  {
    name: 'identify: the allowlist takes an IP address',
    file: CONFIG,
    from: 'return url.host === entry && net.isIP(bareHostname(url)) === 0',
    to: 'return url.host === entry',
    suite: MCP,
  },
  {
    name: 'identify: the allowlist takes a wildcard',
    file: CONFIG,
    from: '!String.match(HOST_CHARACTERS)(entry).pipe(Option.isSome) ||',
    to: '',
    suite: MCP,
  },
  {
    name: "identify: a quota 403 passes the API's upgrade message",
    file: CLIENT,
    from: 'HttpClientResponse.schemaBodyJson(LimitBody),\n                  Effect.flatMap(({ limit }) =>\n                    Effect.fail(new IdentifyLimitError({ limit }))\n                  ),',
    to: 'HttpClientResponse.schemaBodyJson(RefusalBody),\n                  Effect.flatMap(({ message }) =>\n                    Effect.fail(new ApiRefusedError({ statusCode: 403, message }))\n                  ),',
    suite: MCP,
  },
  {
    name: 'identify: the photo goes to the API under another field name',
    file: CLIENT,
    from: "form.append(\n              'images',",
    to: "form.append(\n              'image',",
    suite: MCP,
  },
  {
    name: 'identify: prints a species without a code span',
    file: IDENTIFY,
    from: '`- species ${inlineCode(name)}, ${percent(confidence)} sure`',
    to: '`- species `${name}`, ${percent(confidence)} sure`',
    suite: MCP,
  },
  {
    name: 'identify: prints the family unescaped',
    file: IDENTIFY,
    from: '`Family of the most likely species: ${escapeInlineMarkdown(family)}.`',
    to: '`Family of the most likely species: ${family}.`',
    suite: MCP,
  },
  {
    name: 'identify: asks in French by default',
    file: IDENTIFY,
    from: "(): LanguageCode => 'en'",
    to: "(): LanguageCode => 'fr'",
    suite: MCP,
  },
  {
    name: 'identify: tools/list names no file parameter',
    file: `${TOOLS}/handlers.ts`,
    from: "onSome: (params) => ({ 'openai/fileParams': params }),",
    to: 'onSome: () => ({}),',
    suite: MCP,
  },
  {
    name: 'identify: needs plants:write',
    file: 'packages/shared/src/domains/auth/tool-access.ts',
    from: "identify_plant: { scope: 'photos:write', endpoints: ['plants.aiIdentify'] },",
    to: "identify_plant: { scope: 'plants:write', endpoints: ['plants.aiIdentify'] },",
    suite: MCP,
  },
  {
    name: 'identify: ai-identify stays app-only',
    file: 'packages/api/src/services/auth/endpoint-scopes.ts',
    from: "aiIdentify: 'photos:write',",
    to: "aiIdentify: 'app-only',",
    suite: api(ENDPOINT_SCOPES_TEST),
  },
]
