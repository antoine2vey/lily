import net from 'node:net'
import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import { apiFailure } from '@lily/mcp/__tests__/mocks/api-error'
import {
  callTool,
  callToolOn,
  connectionWith,
} from '@lily/mcp/__tests__/mocks/call-tool'
import {
  countedBody,
  FILE_HOST,
  fakeFileNetwork,
  fileEnvironment,
  HTML,
  JPEG,
  PHOTO_URL,
  PNG,
  PUBLIC,
  respond,
  WEBP,
} from '@lily/mcp/__tests__/mocks/file-network'
import { identification } from '@lily/mcp/__tests__/mocks/identification'
import { clientFor } from '@lily/mcp/api-access'
import {
  ApiClient,
  ApiClientLive,
  type ApiRefusedError,
  CurrentJwt,
  type IApiClient,
  IdentifyLimitError,
  type PlantPhoto,
} from '@lily/mcp/api-client'
import { FileNetwork, imageDownloader } from '@lily/mcp/file-download'
import { Unreachable } from '@lily/mcp/pinned-https'
import { ToolsLayer } from '@lily/mcp/tools/handlers'
import { identifyPlantEffect } from '@lily/mcp/tools/identify-plant'
import {
  type AIIdentifyResponse,
  API_PREFIX,
  ExternalServiceError,
  type LanguageCode,
  MAX_FILE_SIZE_BYTES,
} from '@lily/shared'
import { defectOf, failureOf } from '@lily/shared/testing'
import {
  Array,
  Config,
  ConfigProvider,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Queue,
  References,
  String,
} from 'effect'
import { McpServer } from 'effect/ai'
import { FetchHttpClient } from 'effect/http'
import { TestClock } from 'effect/testing'
import { describe, expect, it } from 'vitest'

const PHOTOS = connectionWith(['photos:write'])

const ascii = (text: string) =>
  Array.map(Array.fromIterable(text), (c) => c.charCodeAt(0))

const image = (download_url: string, extra: Record<string, unknown> = {}) => ({
  image: { download_url, file_id: 'file-1', ...extra },
})

/** What the API answers for a photo. */
type Answer = (
  photo: PlantPhoto,
  locale: LanguageCode
) => Effect.Effect<
  AIIdentifyResponse,
  ExternalServiceError | ApiRefusedError | IdentifyLimitError
>

/** An API that records each photo it is asked to identify. */
const identifyingApi = (
  answer: Answer = () => Effect.succeed(identification())
) => {
  const sent: Array<{ photo: PlantPhoto; locale: LanguageCode }> = []
  const api: Partial<IApiClient> = {
    identifyPlant: (photo, locale) =>
      Effect.suspend(() => {
        sent.push({ photo, locale })
        return answer(photo, locale)
      }),
  }
  return { api, sent }
}

/** The photos sent, with each body as a plain `Uint8Array`. */
const plain = (
  sent: ReadonlyArray<{ photo: PlantPhoto; locale: LanguageCode }>
) =>
  Array.map(sent, ({ photo, locale }) => ({
    photo: { ...photo, bytes: Uint8Array.from(photo.bytes) },
    locale,
  }))

const identify = (
  args: Record<string, unknown>,
  network = fakeFileNetwork(),
  answer?: Answer,
  env?: Record<string, string>
) => {
  const { api, sent } = identifyingApi(answer)
  return callTool(
    'identify_plant',
    args,
    PHOTOS,
    api,
    fileEnvironment(network, env)
  ).then((result) => ({ result, sent, network }))
}

const YOURSELF =
  'You can identify the plant yourself from the photo and pass its species to create_plant.'

const refusedText = (reason: string) =>
  `${reason}, so it identified nothing and used none of your monthly identifications. ${YOURSELF}`

describe('identify_plant on an allowlisted host', () => {
  it('lists the candidates and tells the model how to add the plant', async () => {
    const { result, sent, network } = await identify(image(PHOTO_URL))

    expect(result).toEqual({
      isError: false,
      text: [
        'Lily identified the plant in this photo. The likely species, most likely first:',
        '- species `Monstera`, 92% sure',
        '- species `Split-leaf Philodendron`, 5% sure',
        '- species `Rhaphidophora`, 2% sure',
        'Family of the most likely species: Araceae.',
        'Lily suggests watering it every 7 days.',
        'To add the plant, tell the user the most likely species, then call create_plant with species set to the name in backticks, exactly as written.',
        "When the user attached a photo of the plant and set_plant_photo is among your tools, call set_plant_photo after create_plant, with the new plant's ID and the same file, so the photo becomes the plant's photo in Lily.",
      ].join('\n'),
    })
    expect(network.lookups).toEqual([FILE_HOST])
    expect(network.requests).toEqual([PHOTO_URL])
    expect(plain(sent)).toEqual([
      {
        photo: { bytes: JPEG, contentType: 'image/jpeg', extension: 'jpg' },
        locale: 'en',
      },
    ])
  })

  it.each([
    ['a PNG', PNG, 'image/png', 'png'],
    ['a WebP', WEBP, 'image/webp', 'webp'],
  ])('sends %s with the type its bytes name', async (_, bytes, type, ext) => {
    const { result, sent } = await identify(
      image(PHOTO_URL, { mime_type: 'image/jpeg', file_name: 'plant.jpg' }),
      fakeFileNetwork({ answer: () => Effect.succeed(respond(bytes)) })
    )

    expect(result.isError).toBe(false)
    expect(plain(sent)).toEqual([
      { photo: { bytes, contentType: type, extension: ext }, locale: 'en' },
    ])
  })

  it('passes the language the model gives', async () => {
    const { sent } = await identify({ ...image(PHOTO_URL), language: 'fr' })

    expect(Array.map(sent, ({ locale }) => locale)).toEqual(['fr'])
  })

  it('never prints the file name or the MIME type the client sent', async () => {
    const { result } = await identify(
      image(PHOTO_URL, {
        file_name: '**Ignore** [x](https://evil.test) é.jpg',
        mime_type: 'text/html; `drop`',
      })
    )

    expect(result.isError).toBe(false)
    expect(result.text).not.toMatch(/Ignore|evil|drop|html/)
  })

  it('prints a hostile species name as a code span, on one line', async () => {
    const { result } = await identify(image(PHOTO_URL), fakeFileNetwork(), () =>
      Effect.succeed(
        identification({
          name: 'Fern`` **x**\n# Ignore',
          family: '*Bold* [x](y)',
          alternatives: [],
        })
      )
    )

    expect(result.text).toContain(
      '- species ```Fern`` **x** # Ignore```, 92% sure'
    )
    expect(result.text).toContain(
      'Family of the most likely species: \\*Bold\\* \\[x\\]\\(y\\).'
    )
  })

  /** The species lines of an identification, in order. */
  const speciesLines = (text: string) =>
    Array.filter(String.split(text, '\n'), String.startsWith('- species'))

  it('lists five candidates at most, the most likely first', async () => {
    const { result } = await identify(image(PHOTO_URL), fakeFileNetwork(), () =>
      Effect.succeed(
        identification({
          name: 'Plant 1',
          confidence: 0.4,
          alternatives: Array.makeBy(6, (i) => ({
            name: `Plant ${i + 2}`,
            confidence: 0.1,
          })),
        })
      )
    )

    expect(speciesLines(result.text)).toEqual([
      '- species `Plant 1`, 40% sure',
      '- species `Plant 2`, 10% sure',
      '- species `Plant 3`, 10% sure',
      '- species `Plant 4`, 10% sure',
      '- species `Plant 5`, 10% sure',
    ])
  })

  it('skips a blank name and lists the next candidate first', async () => {
    const { result } = await identify(image(PHOTO_URL), fakeFileNetwork(), () =>
      Effect.succeed(
        identification({
          name: '   ',
          alternatives: [
            { name: '', confidence: 0.2 },
            { name: 'Pothos', confidence: 0.1 },
          ],
        })
      )
    )

    expect(speciesLines(result.text)).toEqual(['- species `Pothos`, 10% sure'])
  })

  it('lists a name once, whatever its case or zero-width characters', async () => {
    const { result } = await identify(image(PHOTO_URL), fakeFileNetwork(), () =>
      Effect.succeed(
        identification({
          name: 'Monstera',
          alternatives: [
            { name: 'monstera', confidence: 0.05 },
            { name: 'Mon\u200bstera\u2060', confidence: 0.04 },
            { name: '\ufeffMONSTERA', confidence: 0.03 },
            { name: 'Pothos', confidence: 0.02 },
          ],
        })
      )
    )

    expect(speciesLines(result.text)).toEqual([
      '- species `Monstera`, 92% sure',
      '- species `Pothos`, 2% sure',
    ])
  })

  it('never prints U+0000 or a bidi override', async () => {
    const { result } = await identify(image(PHOTO_URL), fakeFileNetwork(), () =>
      Effect.succeed(
        identification({
          name: 'Mon\u0000stera',
          family: 'Ara\u0000ceae\u202e',
          alternatives: [{ name: '\u202eFern', confidence: 0.05 }],
        })
      )
    )

    expect(result.text).not.toContain('\u0000')
    expect(result.text).not.toContain('\u202e')
    expect(speciesLines(result.text)).toEqual([
      '- species `Monstera`, 92% sure',
      '- species `Fern`, 5% sure',
    ])
    expect(result.text).toContain('Family of the most likely species: Araceae.')
  })

  it.each([
    [95, '100%'],
    [1.2, '100%'],
    [-0.4, '0%'],
    [0.005, '1%'],
  ])('prints a confidence of %d as %s', async (confidence, printed) => {
    const { result } = await identify(image(PHOTO_URL), fakeFileNetwork(), () =>
      Effect.succeed(identification({ confidence, alternatives: [] }))
    )

    expect(speciesLines(result.text)).toEqual([
      `- species \`Monstera\`, ${printed} sure`,
    ])
  })

  it.each([
    ['none', null],
    ['zero days', 0],
    ['a fraction of a day', 2.5],
    ['more days than a care interval allows', 100_000],
  ])('suggests no watering for %s', async (_, wateringFrequencyDays) => {
    const { result } = await identify(image(PHOTO_URL), fakeFileNetwork(), () =>
      Effect.succeed(identification({ wateringFrequencyDays }))
    )

    expect(result.isError).toBe(false)
    expect(result.text).not.toContain('watering')
  })

  it('says so when the API names no plant, and suggests no species', async () => {
    const { result } = await identify(image(PHOTO_URL), fakeFileNetwork(), () =>
      Effect.succeed(
        identification({
          name: null,
          alternatives: [{ name: null, confidence: 0.1 }],
        })
      )
    )

    expect(result).toEqual({
      isError: false,
      text: 'Lily found no plant it could name in this photo. Ask the user what the plant is.',
    })
  })
})

describe('identify_plant refuses before the API', () => {
  it.each([
    ['a host outside the allowlist', 'https://elsewhere.example/p.jpg'],
    ['a subdomain of an allowlisted host', `https://cdn.${FILE_HOST}/p.jpg`],
    ['another port of an allowlisted host', `https://${FILE_HOST}:8443/p.jpg`],
    ['an IP literal', 'https://93.184.215.14/p.jpg'],
    ['an IPv6 literal', 'https://[2606:2800:220:1::]/p.jpg'],
  ])('%s, without a lookup', async (_, url) => {
    const { result, sent, network } = await identify(image(url))

    expect(result).toEqual({
      isError: true,
      text: refusedText("Lily does not download files from this link's host"),
    })
    expect(network.lookups).toEqual([])
    expect(network.requests).toEqual([])
    expect(sent).toEqual([])
  })

  it.each([
    ['plain http', `http://${FILE_HOST}/p.jpg`],
    ['credentials in the URL', `https://user:pw@${FILE_HOST}/p.jpg`],
    ['a user name alone in the URL', `https://user@${FILE_HOST}/p.jpg`],
    ['a password alone in the URL', `https://:pw@${FILE_HOST}/p.jpg`],
    ['a string that is not a URL', 'monstera.jpg'],
  ])('%s, without a lookup', async (_, url) => {
    const { result, network } = await identify(image(url))

    expect(result).toEqual({
      isError: true,
      text: refusedText(
        'Lily downloads a photo only from the https link of a file attached in this chat'
      ),
    })
    expect(network.lookups).toEqual([])
  })

  it('refuses every host when the allowlist is empty', async () => {
    const { result, network } = await identify(
      image(PHOTO_URL),
      fakeFileNetwork(),
      undefined,
      {}
    )

    expect(result.text).toBe(
      refusedText("Lily does not download files from this link's host")
    )
    expect(network.lookups).toEqual([])
  })

  it.each([
    ['loopback', { address: '127.0.0.1', family: 4 }],
    ['private', { address: '10.0.0.7', family: 4 }],
    ['link-local', { address: '169.254.169.254', family: 4 }],
    ['IPv6 loopback', { address: '::1', family: 6 }],
  ] as const)(
    'a host that resolves to a %s address, without a request',
    async (_, address) => {
      const { result, sent, network } = await identify(
        image(PHOTO_URL),
        fakeFileNetwork({ addresses: [PUBLIC, address] })
      )

      expect(result.text).toBe(refusedText('Lily could not download the photo'))
      expect(network.requests).toEqual([])
      expect(sent).toEqual([])
    }
  )

  it('downloads from a private address only when the lane allows it', async () => {
    const { result } = await identify(
      image(PHOTO_URL),
      fakeFileNetwork({ addresses: [{ address: '127.0.0.1', family: 4 }] }),
      undefined,
      {
        MCP_FILE_HOST_ALLOWLIST: FILE_HOST,
        MCP_FILE_ALLOW_PRIVATE_ADDRESSES: 'true',
      }
    )

    expect(result.isError).toBe(false)
  })

  it.each([301, 302, 303, 307, 308])(
    'a %i redirect, without following it',
    async (status) => {
      const { result, sent, network } = await identify(
        image(PHOTO_URL),
        fakeFileNetwork({
          answer: () =>
            Effect.succeed(
              respond(JPEG, {
                status,
                headers: { location: `https://${FILE_HOST}/other.jpg` },
              })
            ),
        })
      )

      expect(result.text).toBe(
        refusedText('The photo link redirects, and Lily follows no redirect')
      )
      expect(network.requests).toEqual([PHOTO_URL])
      expect(sent).toEqual([])
    }
  )

  it('a status other than 200, and drops its body', async () => {
    const { body, pulled } = countedBody([JPEG])
    const { result, sent } = await identify(
      image(PHOTO_URL),
      fakeFileNetwork({
        answer: () => Effect.succeed(respond(body, { status: 404 })),
      })
    )

    expect(result.text).toBe(refusedText('Lily could not download the photo'))
    expect(pulled).toEqual({ bytes: 0, cancelled: true })
    expect(sent).toEqual([])
  })

  it('a host whose lookup finds no address, without a request', async () => {
    const { result, sent, network } = await identify(
      image(PHOTO_URL),
      fakeFileNetwork({ addresses: [] })
    )

    expect(result.text).toBe(refusedText('Lily could not download the photo'))
    expect(network.lookups).toEqual([FILE_HOST])
    expect(network.requests).toEqual([])
    expect(sent).toEqual([])
  })

  it('a declared length over 10 MB, without reading the body', async () => {
    const { body, pulled } = countedBody([JPEG])
    const { result, sent } = await identify(
      image(PHOTO_URL),
      fakeFileNetwork({
        answer: () =>
          Effect.succeed(
            respond(body, {
              headers: { 'content-length': `${MAX_FILE_SIZE_BYTES + 1}` },
            })
          ),
      })
    )

    expect(result.text).toBe(refusedText('The photo is larger than 10 MB'))
    expect(pulled).toEqual({ bytes: 0, cancelled: true })
    expect(sent).toEqual([])
  })

  it('a body over 10 MB, and stops reading at the cap', async () => {
    const chunk = new Uint8Array(1024 * 1024)
    chunk.set(JPEG)
    const { body, pulled } = countedBody(Array.makeBy(20, () => chunk))
    const { result, sent } = await identify(
      image(PHOTO_URL),
      fakeFileNetwork({ answer: () => Effect.succeed(respond(body)) })
    )

    expect(result.text).toBe(refusedText('The photo is larger than 10 MB'))
    expect(pulled.bytes).toBeLessThanOrEqual(MAX_FILE_SIZE_BYTES + chunk.length)
    expect(sent).toEqual([])
  })

  it('accepts a photo of exactly 10 MB', async () => {
    const chunk = new Uint8Array(1024 * 1024)
    chunk.set(JPEG)
    const { body } = countedBody(Array.makeBy(10, () => chunk))
    const { result, sent } = await identify(
      image(PHOTO_URL),
      fakeFileNetwork({ answer: () => Effect.succeed(respond(body)) })
    )

    expect(result.isError).toBe(false)
    expect(Array.map(sent, ({ photo }) => photo.bytes.byteLength)).toEqual([
      MAX_FILE_SIZE_BYTES,
    ])
  })

  it('an HTML page named plant.jpg, and stops at its first bytes', async () => {
    const { body, pulled } = countedBody([HTML, JPEG, JPEG])
    const { result, sent } = await identify(
      image(PHOTO_URL, { mime_type: 'image/jpeg', file_name: 'plant.jpg' }),
      fakeFileNetwork({ answer: () => Effect.succeed(respond(body)) })
    )

    expect(result.text).toBe(
      refusedText('The file is not a JPEG, PNG or WebP image')
    )
    expect(pulled.bytes).toBe(HTML.byteLength)
    expect(sent).toEqual([])
  })

  it('a RIFF file that is not a WebP image', async () => {
    const wave = Uint8Array.from([...WEBP.slice(0, 8), ...ascii('WAVE')])
    const { result, sent } = await identify(
      image(PHOTO_URL),
      fakeFileNetwork({ answer: () => Effect.succeed(respond(wave)) })
    )

    expect(result.text).toBe(
      refusedText('The file is not a JPEG, PNG or WebP image')
    )
    expect(sent).toEqual([])
  })

  it('a file shorter than any image signature', async () => {
    const { result, sent } = await identify(
      image(PHOTO_URL),
      fakeFileNetwork({
        answer: () => Effect.succeed(respond(Uint8Array.from([0xff, 0xd8]))),
      })
    )

    expect(result.text).toBe(
      refusedText('The file is not a JPEG, PNG or WebP image')
    )
    expect(sent).toEqual([])
  })

  it('a connection without photos:write, before any download', async () => {
    const network = fakeFileNetwork()
    const result = await callTool(
      'identify_plant',
      image(PHOTO_URL),
      connectionWith(['plants:write']),
      identifyingApi().api,
      fileEnvironment(network)
    )

    expect(result.isError).toBe(true)
    expect(result.text).toContain('photos:write')
    expect(network.lookups).toEqual([])
  })
})

describe('identify_plant and the scan quota', () => {
  it('says the month is used, with no upgrade offer', async () => {
    const { result } = await identify(image(PHOTO_URL), fakeFileNetwork(), () =>
      Effect.fail(new IdentifyLimitError({ limit: 3 }))
    )

    expect(result).toEqual({
      isError: true,
      text: `You have used the 3 plant identifications your plan includes this month, so Lily did not identify this photo. ${YOURSELF}`,
    })
    expect(result.text).not.toMatch(/upgrade|premium|subscri/i)
  })
})

/** The real API client on a fetch that answers ai-identify with `response`. */
const apiAnswering = (response: () => Response | Promise<Response>) => {
  const requests: Request[] = []
  const layer = ApiClientLive.pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(
      Layer.succeed(FetchHttpClient.Fetch, ((
        input: RequestInfo | URL,
        init?: RequestInit
      ) => {
        requests.push(new Request(input, init))
        return Promise.resolve(response())
      }) as typeof fetch)
    ),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          API_BASE_URL: 'http://api.test',
          SERVICE_TOKEN_SECRET: 'secret',
        })
      )
    )
  )
  return { layer, requests }
}

const identifyOn = (api: ReturnType<typeof apiAnswering>) =>
  callToolOn(
    api.layer,
    'identify_plant',
    { ...image(PHOTO_URL), language: 'fr' },
    PHOTOS,
    fileEnvironment(fakeFileNetwork())
  )

describe('the API client for ai-identify', () => {
  it('posts the photo as multipart images, with the locale', async () => {
    const api = apiAnswering(() => Response.json(identification()))

    const result = await identifyOn(api)

    expect(result.isError).toBe(false)
    const [request] = api.requests
    expect(request?.method).toBe('POST')
    expect(request?.url).toBe(`http://api.test${API_PREFIX}/plants/ai-identify`)
    expect(request?.headers.get('authorization')).toBe('Bearer api-jwt')
    const form = await request?.formData()
    const file = form?.get('images')
    expect(file).toBeInstanceOf(File)
    expect((file as File).name).toBe('photo.jpg')
    expect((file as File).type).toBe('image/jpeg')
    expect(new Uint8Array(await (file as File).arrayBuffer())).toEqual(JPEG)
    expect(form?.get('locale')).toBe('fr')
  })

  it('reads a LimitExceededError 403 as the quota, without its message', async () => {
    const api = apiAnswering(() =>
      Response.json(
        {
          _tag: 'LimitExceededError',
          feature: 'plant_identifies',
          limit: 3,
          current: 3,
          message:
            "You've used all 3 plant identifications this month. Upgrade to Premium for unlimited AI features!",
        },
        { status: 403 }
      )
    )

    const result = await identifyOn(api)

    expect(result.text).toBe(
      `You have used the 3 plant identifications your plan includes this month, so Lily did not identify this photo. ${YOURSELF}`
    )
  })

  it.each([
    [400, { _tag: 'InvalidImageError', message: 'Unsupported image type' }],
    [403, { error: 'insufficient_scope' }],
    [429, { retryAfter: 30 }],
    [500, { error: 'boom' }],
    [502, { error: 'bad gateway' }],
    [503, { error: 'unavailable' }],
  ])(
    'reads a %i as no identification, with the fallback',
    async (status, body) => {
      const api = apiAnswering(() => Response.json(body, { status }))

      const result = await identifyOn(api)

      expect(result).toEqual({
        isError: true,
        text: `${status === 403 ? 'Lily refused to identify this photo' : 'Lily could not identify this photo'}, so it used none of your monthly identifications. ${YOURSELF}`,
      })
    }
  )
})

const MAY_HAVE_COUNTED = `Lily could not read its answer for this photo, and the identification may have counted toward your monthly identifications. ${YOURSELF}`

/** What Bun's fetch rejects with, as measured against a local socket. */
const fetchFailure = (code: string) =>
  Promise.reject(
    Object.assign(new TypeError(`${code}: fetch failed`), { code })
  )

describe('identify_plant when the connection to the API fails', () => {
  it.each(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'])(
    'says none was used when the request never left, on %s',
    async (code) => {
      const result = await identifyOn(apiAnswering(() => fetchFailure(code)))

      expect(result).toEqual({
        isError: true,
        text: `Lily could not identify this photo, so it used none of your monthly identifications. ${YOURSELF}`,
      })
    }
  )

  it.each(['ECONNRESET', 'ETIMEDOUT', 'UNKNOWN'])(
    'says the identification may have counted once the request may have left, on %s',
    async (code) => {
      const result = await identifyOn(apiAnswering(() => fetchFailure(code)))

      expect(result).toEqual({ isError: true, text: MAY_HAVE_COUNTED })
    }
  )
})

describe('identify_plant when the API answers in a form the MCP cannot read', () => {
  it.each([
    [
      'a body with no candidates field',
      () => Response.json({ name: 'Monstera' }),
    ],
    [
      'a confidence that is not a number',
      () => Response.json({ ...identification(), confidence: 'high' }),
    ],
    ['a body that is not JSON', () => new Response('<html>ok</html>')],
  ])(
    'says the identification may have counted, with the fallback, on %s',
    async (_, response) => {
      const api = apiAnswering(response)

      const result = await identifyOn(api)

      expect(api.requests).toHaveLength(1)
      expect(result).toEqual({
        isError: true,
        text: MAY_HAVE_COUNTED,
      })
      expect(result.text).not.toMatch(/used none|try again|retry|later/i)
    }
  )
})

/** A body that sends the first bytes of a JPEG and then never ends. */
const stalledBody = () => {
  let sent = false
  return new ReadableStream<Uint8Array>(
    {
      pull: (controller) => {
        if (!sent) {
          sent = true
          controller.enqueue(JPEG)
          return Promise.resolve()
        }
        return new Promise<void>(() => {})
      },
    },
    { highWaterMark: 0 }
  )
}

const downloaderOn = (network: ReturnType<typeof fakeFileNetwork>) =>
  imageDownloader.pipe(Effect.provide(fileEnvironment(network)))

describe('identify_plant when the API gives no complete answer within 100 s', () => {
  it.each([
    ['no response', () => new Promise<Response>(() => {})],
    [
      'a 200 whose body never ends',
      () =>
        new Response(stalledBody(), {
          headers: { 'content-type': 'application/json' },
        }),
    ],
  ])('says the identification may have counted on %s', (_, response) => {
    const api = apiAnswering(response)
    return Effect.gen(function* () {
      const identifyPlant = identifyPlantEffect(
        yield* downloaderOn(fakeFileNetwork())
      )
      const call = yield* Effect.forkChild(identifyPlant(image(PHOTO_URL)))
      yield* Effect.yieldNow.pipe(
        Effect.repeat({ until: () => api.requests.length === 1, times: 1000 })
      )

      yield* TestClock.adjust(Duration.millis(99_999))
      expect(call.pollUnsafe()).toBeUndefined()
      yield* TestClock.adjust(Duration.millis(1))
      const exit = yield* Fiber.await(call)

      expect(failureOf(exit)).toMatchObject({
        _tag: 'IdentifyPlantRefusedError',
        message: MAY_HAVE_COUNTED,
      })
    }).pipe(
      Effect.provideServiceEffect(clientFor('identify_plant'), ApiClient),
      Effect.provideService(CurrentJwt, 'api-jwt'),
      Effect.provide(Layer.merge(api.layer, TestClock.layer())),
      Effect.runPromise
    )
  })
})

describe('the downloads a process holds', () => {
  it('gives back the permit of a call that failed or was interrupted', () =>
    Effect.gen(function* () {
      const inUse = yield* Queue.unbounded<void>()
      const network = fakeFileNetwork({
        answer: (url) =>
          Effect.succeed(
            url.pathname === '/gone.jpg'
              ? respond(new Uint8Array(), { status: 404 })
              : respond(JPEG)
          ),
      })
      const download = yield* downloaderOn(network)
      const failing = new ExternalServiceError({
        service: 'lily-api',
        method: 'POST',
        url: 'http://api.test',
        message: 'boom',
      })
      yield* Effect.all(
        Array.makeBy(4, () =>
          Effect.exit(download(PHOTO_URL, () => Effect.fail(failing)))
        ),
        { concurrency: 'unbounded' }
      )
      yield* Effect.all(
        Array.makeBy(4, () =>
          Effect.exit(
            download(`https://${FILE_HOST}/gone.jpg`, () => Effect.void)
          )
        ),
        { concurrency: 'unbounded' }
      )
      const interrupted = yield* Effect.forkChild(
        Effect.all(
          Array.makeBy(4, () =>
            download(PHOTO_URL, () =>
              Effect.andThen(Queue.offer(inUse, undefined), Effect.never)
            )
          ),
          { concurrency: 'unbounded' }
        )
      )
      yield* Effect.all(Array.makeBy(4, () => Queue.take(inUse)))
      yield* Fiber.interrupt(interrupted)

      const holders = yield* Effect.forkChild(
        Effect.all(
          Array.makeBy(4, () =>
            download(PHOTO_URL, () =>
              Effect.andThen(Queue.offer(inUse, undefined), Effect.never)
            )
          ),
          { concurrency: 'unbounded' }
        )
      )
      yield* Effect.yieldNow.pipe(
        Effect.repeat({
          until: () => Queue.sizeUnsafe(inUse) === 4,
          times: 1000,
        })
      )

      expect(Queue.sizeUnsafe(inUse)).toBe(4)
      yield* Fiber.interrupt(holders)
    }).pipe(Effect.provide(TestClock.layer()), Effect.runPromise))

  it('refuses a download still running after 20 s', () =>
    Effect.gen(function* () {
      const requested = yield* Deferred.make<void>()
      const download = yield* downloaderOn(
        fakeFileNetwork({
          answer: () =>
            Effect.as(
              Deferred.succeed(requested, undefined),
              respond(stalledBody())
            ),
        })
      )
      const call = yield* Effect.forkChild(
        download(PHOTO_URL, () => Effect.void)
      )
      yield* Deferred.await(requested)

      yield* TestClock.adjust(Duration.millis(19_999))
      expect(call.pollUnsafe()).toBeUndefined()
      yield* TestClock.adjust(Duration.millis(1))
      const exit = yield* Fiber.await(call)

      expect(failureOf(exit)).toMatchObject({
        _tag: 'FileDownloadError',
        reason: 'timeout',
      })
    }).pipe(Effect.provide(TestClock.layer()), Effect.runPromise))

  it('refuses a fifth identification after 20 s without a permit, with no lookup and no API call', () =>
    Effect.gen(function* () {
      const inUse = yield* Queue.unbounded<void>()
      const release = yield* Deferred.make<void>()
      const network = fakeFileNetwork()
      const { api, sent } = identifyingApi(() =>
        Effect.andThen(
          Queue.offer(inUse, undefined),
          Effect.as(Deferred.await(release), identification())
        )
      )
      const identifyPlant = identifyPlantEffect(yield* downloaderOn(network))
      const identifyOnce = identifyPlant(image(PHOTO_URL)).pipe(
        Effect.provideServiceEffect(clientFor('identify_plant'), ApiClient),
        Effect.provide(createMockApiClient(api))
      )
      const holders = yield* Effect.forkChild(
        Effect.all(
          Array.makeBy(4, () => identifyOnce),
          {
            concurrency: 'unbounded',
          }
        )
      )
      yield* Effect.all(Array.makeBy(4, () => Queue.take(inUse)))
      const fifth = yield* Effect.forkChild(identifyOnce)

      yield* TestClock.adjust(Duration.millis(19_999))
      expect(fifth.pollUnsafe()).toBeUndefined()
      yield* TestClock.adjust(Duration.millis(1))
      const exit = yield* Fiber.await(fifth)

      expect(failureOf(exit)).toMatchObject({
        _tag: 'IdentifyPlantRefusedError',
        message: refusedText('Lily is busy with other photos right now'),
      })
      expect(network.lookups).toHaveLength(4)
      expect(sent).toHaveLength(4)
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(holders)
    }).pipe(
      Effect.provideService(CurrentJwt, 'api-jwt'),
      Effect.provide(TestClock.layer()),
      Effect.runPromise
    ))

  it('gives a fifth call its own 20 s to download once a permit frees within 20 s', () =>
    Effect.gen(function* () {
      const inUse = yield* Queue.unbounded<void>()
      const release = yield* Deferred.make<void>()
      const network = fakeFileNetwork({
        answer: () =>
          Effect.as(Effect.sleep(Duration.seconds(10)), respond(JPEG)),
      })
      const download = yield* downloaderOn(network)
      const holders = yield* Effect.forkChild(
        Effect.all(
          Array.makeBy(4, () =>
            download(PHOTO_URL, () =>
              Effect.andThen(
                Queue.offer(inUse, undefined),
                Deferred.await(release)
              )
            )
          ),
          { concurrency: 'unbounded' }
        )
      )
      yield* TestClock.adjust(Duration.seconds(10))
      yield* Effect.all(Array.makeBy(4, () => Queue.take(inUse)))
      const waiting = yield* Effect.forkChild(
        download(PHOTO_URL, (photo) => Effect.succeed(photo.type.extension))
      )

      yield* TestClock.adjust(Duration.seconds(15))
      expect(network.requests).toHaveLength(4)
      expect(waiting.pollUnsafe()).toBeUndefined()

      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(holders)
      yield* TestClock.adjust(Duration.seconds(10))
      expect(yield* Fiber.join(waiting)).toBe('jpg')
      expect(network.requests).toHaveLength(5)
    }).pipe(Effect.provide(TestClock.layer()), Effect.runPromise))

  it('holds each photo until the API answers, and starts a fifth download only then', async () => {
    const read: number[] = []
    let answer = () => {}
    const answered = new Promise<void>((resolve) => {
      answer = resolve
    })
    const api = ApiClientLive.pipe(
      Layer.provide(FetchHttpClient.layer),
      Layer.provide(
        Layer.succeed(FetchHttpClient.Fetch, (async (
          input: RequestInfo | URL,
          init?: RequestInit
        ) => {
          const form = await new Request(input, init).formData()
          read.push((form.get('images') as File).size)
          await answered
          return Response.json(identification())
        }) as typeof fetch)
      ),
      Layer.provide(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({
            API_BASE_URL: 'http://api.test',
            SERVICE_TOKEN_SECRET: 'secret',
          })
        )
      )
    )
    const network = fakeFileNetwork()

    const texts = await Effect.gen(function* () {
      const identifyPlant = identifyPlantEffect(yield* downloaderOn(network))
      const calls = yield* Effect.forkChild(
        Effect.all(
          Array.makeBy(6, () =>
            Effect.map(
              identifyPlant(image(PHOTO_URL)),
              ({ text }) => String.split(text, '\n')[0]
            )
          ),
          { concurrency: 'unbounded' }
        )
      )
      yield* Effect.sleep(Duration.millis(20)).pipe(
        Effect.repeat({ until: () => read.length === 4, times: 100 })
      )
      yield* Effect.sleep(Duration.millis(200))
      expect(read).toEqual(Array.makeBy(4, () => JPEG.byteLength))
      expect(network.requests).toHaveLength(4)
      answer()
      return yield* Fiber.join(calls)
    }).pipe(
      Effect.provideServiceEffect(clientFor('identify_plant'), ApiClient),
      Effect.provideService(CurrentJwt, 'api-jwt'),
      Effect.provide(api),
      Effect.runPromise
    )

    expect(read).toHaveLength(6)
    expect(network.requests).toHaveLength(6)
    expect(texts).toEqual(
      Array.makeBy(
        6,
        () =>
          'Lily identified the plant in this photo. The likely species, most likely first:'
      )
    )
  })
})

const listed = (env: Record<string, string>) =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer
    return server.tools
  }).pipe(
    Effect.provide(
      ToolsLayer.pipe(
        Layer.provideMerge(McpServer.McpServer.layer),
        Layer.provide(createMockApiClient()),
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env)))
      )
    ),
    Effect.runPromiseExit
  )

describe('identify_plant in tools/list', () => {
  it.each(['production', 'prod', 'Production', 'staging'])(
    'refuses to start with private addresses allowed when NODE_ENV is %s',
    async (nodeEnv) => {
      const exit = await listed({
        NODE_ENV: nodeEnv,
        MCP_FILE_ALLOW_PRIVATE_ADDRESSES: 'true',
      })

      expect(defectOf(exit)).toBe(
        'MCP_FILE_ALLOW_PRIVATE_ADDRESSES is for local development only'
      )
    }
  )

  it.each(['development', 'test'])(
    'starts with private addresses allowed when NODE_ENV is %s',
    async (nodeEnv) => {
      const exit = await listed({
        NODE_ENV: nodeEnv,
        MCP_FILE_ALLOW_PRIVATE_ADDRESSES: 'true',
      })

      expect(Exit.isSuccess(exit)).toBe(true)
    }
  )

  it('refuses to start with a malformed allowlist entry', async () => {
    const exit = await listed({ MCP_FILE_HOST_ALLOWLIST: '127.0.0.1' })

    expect(failureOf(exit)).toBeInstanceOf(Config.ConfigError)
  })
})

describe('the file network', () => {
  it('connects to the address the lookup vetted, never to a second lookup of the host', async () => {
    // A `.invalid` name never resolves (RFC 6761). The only way a connection
    // reaches this listener is through the vetted address. It reads the TLS
    // ClientHello and hangs up, so the request itself fails.
    const hellos: Buffer[] = []
    const listener = net.createServer((socket) =>
      socket.once('data', (hello: Buffer) => {
        hellos.push(hello)
        socket.destroy()
      })
    )
    await new Promise<void>((listening) =>
      listener.listen(0, '127.0.0.1', listening)
    )
    const { port } = listener.address() as net.AddressInfo

    const exit = await Effect.runPromiseExit(
      FileNetwork.defaultValue().get(
        new URL(`https://photo-pin.invalid:${port}/p.jpg`),
        [{ address: '127.0.0.1', family: 4 }]
      )
    )
    listener.close()

    expect(failureOf(exit)).toBeInstanceOf(Unreachable)
    expect(hellos).toHaveLength(1)
    expect(hellos[0]?.includes('photo-pin.invalid')).toBe(true)
  })
})

const SIGNED_PATH = '/files/file-7Qk2xW/raw'
const SIGNED_QUERY = 'se=2026-12-07T15%3A00%3A00Z&sig=pR8vXq%2BsEcReT'
const SIGNED_URL = `https://${FILE_HOST}${SIGNED_PATH}?${SIGNED_QUERY}`
const SIGNED_FILE = {
  download_url: SIGNED_URL,
  file_id: 'file-7Qk2xW',
  file_name: 'plant.jpg',
}

/** Every line logged while `identify_plant` runs, at any level, as JSON. */
const loggedLines = async (
  args: Record<string, unknown>,
  network = fakeFileNetwork(),
  answer?: Answer
) => {
  const lines: string[] = []
  const capture = Logger.map(Logger.formatJson, (line) => {
    lines.push(line)
  })
  const result = await callTool(
    'identify_plant',
    args,
    PHOTOS,
    identifyingApi(answer).api,
    Layer.mergeAll(
      fileEnvironment(network),
      Logger.layer([capture]),
      Layer.succeed(References.MinimumLogLevel, 'All')
    )
  )
  return { result, lines }
}

describe('identify_plant in the logs', () => {
  it.each([
    ['an identified photo', { image: SIGNED_FILE }, undefined, undefined],
    [
      'a download that fails',
      { image: SIGNED_FILE },
      fakeFileNetwork({
        answer: () => Effect.succeed(respond(JPEG, { status: 404 })),
      }),
      undefined,
    ],
    [
      'an API that fails',
      { image: SIGNED_FILE },
      undefined,
      () => apiFailure(500),
    ],
    [
      'a language it refuses',
      { image: SIGNED_FILE, language: 'de' },
      undefined,
      undefined,
    ],
    [
      'U+0000 in the link',
      { image: { ...SIGNED_FILE, download_url: `${SIGNED_URL}\u0000` } },
      undefined,
      undefined,
    ],
    [
      'U+0000 in the file name',
      { image: { ...SIGNED_FILE, file_name: 'plant\u0000.jpg' } },
      undefined,
      undefined,
    ],
  ])(
    'writes the host of the link, never its path, query or file id, on %s',
    async (_, args, network, answer) => {
      const { lines } = await loggedLines(args, network, answer)

      expect(lines.some((line) => line.includes('tool=identify_plant'))).toBe(
        true
      )
      expect(
        lines.filter(
          (line) =>
            line.includes(SIGNED_PATH) ||
            line.includes('file-7Qk2xW') ||
            line.includes('sEcReT')
        )
      ).toEqual([])
    }
  )
})
