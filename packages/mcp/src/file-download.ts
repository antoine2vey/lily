import {
  LocalOnlyAllowed,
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
import {
  IMAGE_SIGNATURE_BYTES,
  type ImageType,
  MAX_FILE_SIZE_BYTES,
  sniffImageType,
} from '@lily/shared'
import {
  Array,
  Context,
  Duration,
  Effect,
  Option,
  pipe,
  Schema,
  Semaphore,
} from 'effect'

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
  'busy',
] as const

export class FileDownloadError extends Schema.TaggedError<
  FileDownloadError,
  { readonly brand: unique symbol }
>()('FileDownloadError', { reason: Schema.Literals(DOWNLOAD_REFUSALS) }) {}

const refuse = (reason: FileDownloadError['reason']) =>
  new FileDownloadError({ reason })

const NOT_DOWNLOADED = 'Lily could not download the photo'

// A private address reads as an unreachable host, so the text cannot tell
// one from the other.
const DOWNLOAD_REFUSED: Record<FileDownloadError['reason'], string> = {
  url: 'Lily downloads a photo only from the https link of a file attached in this chat',
  host: "Lily does not download files from this link's host",
  address: NOT_DOWNLOADED,
  unreachable: NOT_DOWNLOADED,
  status: NOT_DOWNLOADED,
  timeout: NOT_DOWNLOADED,
  redirect: 'The photo link redirects, and Lily follows no redirect',
  too_large: 'The photo is larger than 10 MB',
  not_image: 'The file is not a JPEG, PNG or WebP image',
  busy: 'Lily is busy with other photos right now',
}

/**
 * Why Lily did not take the photo, as a clause that never names the file.
 * Each tool ends the sentence with what the refusal left undone.
 */
export const downloadRefusal = ({ reason }: FileDownloadError): string =>
  DOWNLOAD_REFUSED[reason]

/**
 * The two network calls a download makes. `get` connects only to the
 * addresses it is given and follows no redirect.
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

// A held photo is up to 10 MB, plus what reading and uploading it allocate.
// Bounding the photos held at once bounds that memory.
const HELD_DOWNLOADS = 4

const cancel = (body: ReadableStream<Uint8Array>) =>
  Effect.tryPromise(() => body.cancel()).pipe(Effect.ignore)

type Read =
  | { readonly _tag: 'Image'; readonly image: DownloadedImage }
  | { readonly _tag: 'Refused'; readonly reason: 'too_large' | 'not_image' }

// The photo's buffer starts at 1 MB and doubles. Sizing it from the declared
// length up front measured a higher peak memory with 20 calls at once.
const FIRST_BUFFER_BYTES = 1024 * 1024

/**
 * Reads the body until it passes `MAX_FILE_SIZE_BYTES` or its first bytes
 * name no image type, and stops reading there. The photo is one buffer:
 * each chunk is copied in as it arrives, then dropped.
 */
const readImage = (body: ReadableStream<Uint8Array>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => body.getReader()),
    (reader) =>
      Effect.tryPromise({
        try: async (): Promise<Read> => {
          let photo = new Uint8Array(FIRST_BUFFER_BYTES)
          let size = 0
          let type = Option.none<ImageType>()
          for (;;) {
            const chunk = await reader.read()
            if (!chunk.done) {
              const end = size + chunk.value.byteLength
              if (end > MAX_FILE_SIZE_BYTES) {
                return { _tag: 'Refused', reason: 'too_large' }
              }
              if (end > photo.byteLength) {
                const grown = new Uint8Array(
                  Math.min(
                    MAX_FILE_SIZE_BYTES,
                    Math.max(end, photo.byteLength * 2)
                  )
                )
                grown.set(photo.subarray(0, size))
                photo = grown
              }
              photo.set(chunk.value, size)
              size = end
            }
            if (
              Option.isNone(type) &&
              (chunk.done || size >= IMAGE_SIGNATURE_BYTES)
            ) {
              type = sniffImageType(photo.subarray(0, size))
              if (Option.isNone(type)) {
                return { _tag: 'Refused', reason: 'not_image' }
              }
            }
            if (chunk.done && Option.isSome(type)) {
              return {
                _tag: 'Image',
                image: { bytes: photo.subarray(0, size), type: type.value },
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
 *
 * The download hands the image to `use` and holds one of the process's
 * `HELD_DOWNLOADS` permits from its lookup until `use` ends. A call past the
 * limit waits at most 20 s for a permit and is refused as `busy` after that.
 * Its download's own 20 s starts when it gets one.
 */
export const imageDownloader = Effect.gen(function* () {
  const hosts = yield* McpFileHostAllowlist
  const allowPrivate = yield* McpFileAllowPrivateAddresses
  if (allowPrivate && !(yield* LocalOnlyAllowed)) {
    return yield* Effect.die(
      'MCP_FILE_ALLOW_PRIVATE_ADDRESSES is for local development only'
    )
  }
  const network = yield* FileNetwork
  const held = yield* Semaphore.make(HELD_DOWNLOADS)

  const allowedUrl = Effect.fn(function* (downloadUrl: string) {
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
    return url
  })

  const fetchImage = Effect.fn(
    function* (url: URL) {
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

  const takePermit = held.take(1).pipe(
    Effect.timeoutOption(DOWNLOAD_TIMEOUT),
    Effect.timed,
    Effect.tap(([waited]) =>
      Effect.annotateCurrentSpan('permit_wait_ms', Duration.toMillis(waited))
    ),
    Effect.flatMap(([, permit]) =>
      Option.isSome(permit) ? Effect.void : Effect.fail(refuse('busy'))
    )
  )

  return <A, E, R>(
    downloadUrl: string,
    use: (image: DownloadedImage) => Effect.Effect<A, E, R>
  ): Effect.Effect<A, E | FileDownloadError, R> =>
    allowedUrl(downloadUrl).pipe(
      Effect.flatMap((url) =>
        Effect.acquireUseRelease(
          takePermit,
          () => Effect.flatMap(fetchImage(url), use),
          () => held.release(1)
        )
      ),
      Effect.withSpan('FileDownload.image')
    )
})

export type ImageDownload = Effect.Success<typeof imageDownloader>
