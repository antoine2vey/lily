import {
  McpFileAllowPrivateAddresses,
  McpFileHostAllowlist,
} from '@lily/mcp/config'
import {
  bareHostname,
  isPublicAddress,
  lookupAddresses,
  type PinnedResponse,
  pinnedGet,
  type ResolvedAddress,
  type Unreachable,
} from '@lily/mcp/pinned-https'
import { MAX_FILE_SIZE_BYTES } from '@lily/shared'
import {
  Array,
  Config,
  Context,
  Duration,
  Effect,
  Option,
  pipe,
  Schema,
} from 'effect'

/** An image type the API identifies, told apart by its first bytes. */
export interface ImageType {
  readonly contentType: string
  readonly extension: string
  readonly matches: (bytes: Uint8Array) => boolean
}

const hasBytesAt = (
  bytes: Uint8Array,
  offset: number,
  expected: ReadonlyArray<number>
) => Array.every(expected, (byte, i) => bytes[offset + i] === byte)

const ascii = (text: string) =>
  Array.map(Array.fromIterable(text), (char) => char.charCodeAt(0))

export const IMAGE_TYPES: ReadonlyArray<ImageType> = [
  {
    contentType: 'image/jpeg',
    extension: 'jpg',
    matches: (bytes) => hasBytesAt(bytes, 0, [0xff, 0xd8, 0xff]),
  },
  {
    contentType: 'image/png',
    extension: 'png',
    matches: (bytes) =>
      hasBytesAt(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  {
    contentType: 'image/webp',
    extension: 'webp',
    matches: (bytes) =>
      hasBytesAt(bytes, 0, ascii('RIFF')) &&
      hasBytesAt(bytes, 8, ascii('WEBP')),
  },
]

// The longest signature, the WebP one, ends at byte 12.
const SIGNATURE_BYTES = 12

const imageTypeOf = (bytes: Uint8Array): Option.Option<ImageType> =>
  Array.findFirst(IMAGE_TYPES, (type) => type.matches(bytes))

export interface DownloadedImage {
  readonly bytes: Uint8Array<ArrayBuffer>
  readonly type: ImageType
}

export const DOWNLOAD_REFUSALS = [
  'url',
  'host',
  'address',
  'unreachable',
  'redirect',
  'status',
  'too_large',
  'not_image',
  'timeout',
] as const

export class FileDownloadError extends Schema.TaggedError<
  FileDownloadError,
  { readonly brand: unique symbol }
>()('FileDownloadError', { reason: Schema.Literals(DOWNLOAD_REFUSALS) }) {}

const refuse = (reason: FileDownloadError['reason']) =>
  new FileDownloadError({ reason })

/**
 * The two network calls a download makes. `get` connects only to the
 * addresses it is given and follows no redirect. Tests replace it, so they
 * never reach the network.
 */
export const FileNetwork = Context.Reference<{
  readonly lookup: (
    hostname: string
  ) => Effect.Effect<ReadonlyArray<ResolvedAddress>, Unreachable>
  readonly get: (
    url: URL,
    addresses: Array.NonEmptyReadonlyArray<ResolvedAddress>
  ) => Effect.Effect<PinnedResponse, Unreachable>
}>('@lily/mcp/FileNetwork', {
  defaultValue: () => ({
    lookup: lookupAddresses,
    get: (url, addresses) =>
      pinnedGet(url, addresses, 'image/jpeg, image/png, image/webp'),
  }),
})

const DOWNLOAD_TIMEOUT = Duration.seconds(20)

const cancel = (body: ReadableStream<Uint8Array>) =>
  Effect.tryPromise(() => body.cancel()).pipe(Effect.ignore)

type Read =
  | { readonly _tag: 'Image'; readonly image: DownloadedImage }
  | { readonly _tag: 'Refused'; readonly reason: 'too_large' | 'not_image' }

/**
 * Reads the body until it passes `MAX_FILE_SIZE_BYTES` or its first bytes
 * name no image type, and stops reading there.
 */
const readImage = (body: ReadableStream<Uint8Array>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => body.getReader()),
    (reader) =>
      Effect.tryPromise({
        try: async (): Promise<Read> => {
          const chunks: Uint8Array[] = []
          let size = 0
          let type = Option.none<ImageType>()
          for (;;) {
            const chunk = await reader.read()
            if (!chunk.done) {
              size += chunk.value.byteLength
              if (size > MAX_FILE_SIZE_BYTES) {
                return { _tag: 'Refused', reason: 'too_large' }
              }
              chunks.push(chunk.value)
            }
            if (
              Option.isNone(type) &&
              (chunk.done || size >= SIGNATURE_BYTES)
            ) {
              type = imageTypeOf(Buffer.concat(chunks))
              if (Option.isNone(type)) {
                return { _tag: 'Refused', reason: 'not_image' }
              }
            }
            if (chunk.done && Option.isSome(type)) {
              return {
                _tag: 'Image',
                image: { bytes: Buffer.concat(chunks), type: type.value },
              }
            }
          }
        },
        catch: () => refuse('unreachable'),
      }),
    (reader) => Effect.tryPromise(() => reader.cancel()).pipe(Effect.ignore)
  )

const contentLength = (response: PinnedResponse) =>
  pipe(
    Option.fromNullishOr(response.headers['content-length']),
    Option.map(Number),
    Option.filter(Number.isFinite)
  )

/**
 * Builds the download of an image from its `download_url`: https only, from
 * an allowlisted host, to a public address unless private addresses are
 * allowed, without redirects, at most `MAX_FILE_SIZE_BYTES`, and a JPEG, PNG
 * or WebP by its first bytes. Every refusal happens before the API is
 * called.
 */
export const imageDownloader = Effect.gen(function* () {
  const hosts = yield* McpFileHostAllowlist
  const allowPrivate = yield* McpFileAllowPrivateAddresses
  const nodeEnv = yield* Config.String('NODE_ENV').pipe(
    Config.withDefault('development')
  )
  if (allowPrivate && nodeEnv === 'production') {
    return yield* Effect.die(
      'MCP_FILE_ALLOW_PRIVATE_ADDRESSES is for local development only'
    )
  }
  const network = yield* FileNetwork

  return Effect.fn('FileDownload.image')(
    function* (downloadUrl: string) {
      if (!URL.canParse(downloadUrl)) return yield* refuse('url')
      const url = new URL(downloadUrl)
      if (
        url.protocol !== 'https:' ||
        url.username !== '' ||
        url.password !== ''
      ) {
        return yield* refuse('url')
      }
      if (!Array.contains(hosts, url.host)) {
        yield* Effect.logWarning(`file host not allowlisted: ${url.host}`)
        return yield* refuse('host')
      }

      const addresses = yield* network
        .lookup(bareHostname(url))
        .pipe(Effect.mapError(() => refuse('unreachable')))
      if (!Array.isReadonlyArrayNonEmpty(addresses)) {
        return yield* refuse('unreachable')
      }
      if (!allowPrivate && !Array.every(addresses, isPublicAddress)) {
        return yield* refuse('address')
      }

      const response = yield* network
        .get(url, addresses)
        .pipe(Effect.mapError(() => refuse('unreachable')))
      if (response.status !== 200) {
        yield* cancel(response.body)
        return yield* refuse(
          response.status >= 300 && response.status < 400
            ? 'redirect'
            : 'status'
        )
      }
      if (
        Option.exists(contentLength(response), (n) => n > MAX_FILE_SIZE_BYTES)
      ) {
        yield* cancel(response.body)
        return yield* refuse('too_large')
      }

      const read = yield* readImage(response.body)
      return read._tag === 'Image' ? read.image : yield* refuse(read.reason)
    },
    Effect.timeoutOrElse({
      duration: DOWNLOAD_TIMEOUT,
      orElse: () => Effect.fail(refuse('timeout')),
    })
  )
})

export type ImageDownload = Effect.Success<typeof imageDownloader>
