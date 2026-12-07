import { FileNetwork } from '@lily/mcp/file-download'
import type {
  PinnedResponse,
  ResolvedAddress,
  Unreachable,
} from '@lily/mcp/pinned-https'
import { ConfigProvider, Effect, Layer } from 'effect'

export const FILE_HOST = 'files.example'
export const PHOTO_URL = `https://${FILE_HOST}/photos/monstera.jpg?sig=abc`

export const PUBLIC: ResolvedAddress = { address: '93.184.215.14', family: 4 }

const padded = (head: ReadonlyArray<number>) =>
  Uint8Array.from([...head, ...Array.from({ length: 32 }, (_, i) => i)])

const ascii = (text: string) => Array.from(text, (char) => char.charCodeAt(0))

export const JPEG = padded([0xff, 0xd8, 0xff, 0xe0])
export const PNG = padded([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
export const WEBP = padded([...ascii('RIFF'), 0x24, 0, 0, 0, ...ascii('WEBP')])
export const HTML = Uint8Array.from(
  ascii('<!doctype html><html><body>not a photo</body></html>')
)

/**
 * A body served in `chunks`, which counts the bytes the reader pulled and
 * notes whether the reader cancelled it.
 */
export const countedBody = (chunks: ReadonlyArray<Uint8Array>) => {
  let index = 0
  const pulled = { bytes: 0, cancelled: false }
  // No high-water mark, so the stream pulls a chunk only when it is read.
  const body = new ReadableStream<Uint8Array>(
    {
      pull: (controller) => {
        const chunk = chunks[index]
        index += 1
        if (chunk === undefined) {
          controller.close()
          return
        }
        pulled.bytes += chunk.byteLength
        controller.enqueue(chunk)
      },
      cancel: () => {
        pulled.cancelled = true
      },
    },
    { highWaterMark: 0 }
  )
  return { body, pulled }
}

export const respond = (
  body: Uint8Array | ReadableStream<Uint8Array>,
  {
    status = 200,
    headers = {},
  }: { status?: number; headers?: Record<string, string> } = {}
): PinnedResponse => ({
  status,
  headers,
  body:
    body instanceof ReadableStream
      ? body
      : (new Response(new Blob([Uint8Array.from(body)]))
          .body as ReadableStream<Uint8Array>),
})

/** A file network that records every lookup and request it is asked for. */
export const fakeFileNetwork = ({
  addresses = [PUBLIC],
  answer = () => Effect.succeed(respond(JPEG)),
}: {
  addresses?: ReadonlyArray<ResolvedAddress>
  answer?: (url: URL) => Effect.Effect<PinnedResponse, Unreachable>
} = {}) => {
  const lookups: string[] = []
  const requests: string[] = []
  const layer = Layer.succeed(FileNetwork, {
    lookup: (hostname) =>
      Effect.sync(() => {
        lookups.push(hostname)
        return addresses
      }),
    get: (url) =>
      Effect.suspend(() => {
        requests.push(url.href)
        return answer(url)
      }),
  })
  return { layer, lookups, requests }
}

/** The configuration and file network a test of `identify_plant` runs on. */
export const fileEnvironment = (
  network: ReturnType<typeof fakeFileNetwork>,
  env: Record<string, string> = { MCP_FILE_HOST_ALLOWLIST: FILE_HOST }
) =>
  Layer.mergeAll(
    network.layer,
    ConfigProvider.layer(ConfigProvider.fromUnknown(env))
  )
