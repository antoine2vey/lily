import {
  apiFailure,
  HOSTILE_NAME,
  HOSTILE_NAME_ESCAPED,
} from '@lily/mcp/__tests__/mocks/api-error'
import {
  callTool,
  callToolOn,
  connectionWith,
} from '@lily/mcp/__tests__/mocks/call-tool'
import {
  fakeFileNetwork,
  fileEnvironment,
  HTML,
  JPEG,
  PHOTO_URL,
  respond,
} from '@lily/mcp/__tests__/mocks/file-network'
import { makePlant } from '@lily/mcp/__tests__/mocks/plant'
import {
  ApiClientLive,
  ApiRefusedError,
  type IApiClient,
  type PlantPhoto,
} from '@lily/mcp/api-client'
import { API_PREFIX, type ExternalServiceError } from '@lily/shared'
import { Plant } from '@lily/shared/plant'
import { Array, ConfigProvider, Effect, Layer, Schema } from 'effect'
import { FetchHttpClient } from 'effect/http'
import { describe, expect, it } from 'vitest'

const PLANT_ID = '3f2b8c1e-5d4a-4b7e-9c0d-1a2b3c4d5e6f'

const PHOTOS = connectionWith(['photos:write'])

const args = (download_url = PHOTO_URL) => ({
  plantId: PLANT_ID,
  image: { download_url, file_id: 'file-1' },
})

type Answer = (
  plantId: string,
  photo: PlantPhoto
) => Effect.Effect<Plant, ExternalServiceError | ApiRefusedError>

/** An API that records each photo it is asked to set. */
const photoApi = (
  answer: Answer = () => Effect.succeed(makePlant({ name: 'Kitchen fern' }))
) => {
  const sent: Array<{ plantId: string; photo: PlantPhoto }> = []
  const api: Partial<IApiClient> = {
    setPlantImage: (plantId, photo) =>
      Effect.suspend(() => {
        sent.push({
          plantId,
          photo: { ...photo, bytes: Uint8Array.from(photo.bytes) },
        })
        return answer(plantId, photo)
      }),
  }
  return { api, sent }
}

const setPhoto = (
  call: Record<string, unknown> = args(),
  network = fakeFileNetwork(),
  answer?: Answer,
  connection = PHOTOS
) => {
  const { api, sent } = photoApi(answer)
  return callTool(
    'set_plant_photo',
    call,
    connection,
    api,
    fileEnvironment(network)
  ).then((result) => ({ result, sent, network }))
}

describe('set_plant_photo', () => {
  it("sends the downloaded photo as the plant's photo, and names the plant", async () => {
    const { result, sent, network } = await setPhoto()

    expect(result).toEqual({
      isError: false,
      text: 'The photo is now the photo of Kitchen fern, the one Lily shows on its card.',
    })
    expect(network.requests).toEqual([PHOTO_URL])
    expect(sent).toEqual([
      {
        plantId: PLANT_ID,
        photo: { bytes: JPEG, contentType: 'image/jpeg', extension: 'jpg' },
      },
    ])
  })

  it('escapes the name of the plant', async () => {
    const { result } = await setPhoto(args(), fakeFileNetwork(), () =>
      Effect.succeed(makePlant({ name: HOSTILE_NAME }))
    )

    expect(result.text).toBe(
      `The photo is now the photo of ${HOSTILE_NAME_ESCAPED}, the one Lily shows on its card.`
    )
  })

  it('refuses a file that is not an image, without calling the API', async () => {
    const { result, sent } = await setPhoto(
      args(),
      fakeFileNetwork({ answer: () => Effect.succeed(respond(HTML)) })
    )

    expect(result).toEqual({
      isError: true,
      text: "The file is not a JPEG, PNG or WebP image, so the plant's photo did not change.",
    })
    expect(sent).toEqual([])
  })

  it('refuses a host outside the allowlist, without a lookup', async () => {
    const { result, sent, network } = await setPhoto(
      args('https://elsewhere.example/p.jpg')
    )

    expect(result).toEqual({
      isError: true,
      text: "Lily does not download files from this link's host, so the plant's photo did not change.",
    })
    expect(result.text).not.toMatch(/identif/i)
    expect(network.lookups).toEqual([])
    expect(sent).toEqual([])
  })

  it.each([404, 403])(
    'answers a %i with the plant ID it looked for',
    async (status) => {
      const { result } = await setPhoto(args(), fakeFileNetwork(), () =>
        apiFailure(status, 'PUT')
      )

      expect(result).toEqual({
        isError: true,
        text: `No plant with ID \`${PLANT_ID}\` among your plants, so no photo changed.`,
      })
    }
  )

  it('says a plant in the cemetery keeps its photo', async () => {
    const { result } = await setPhoto(args(), fakeFileNetwork(), () =>
      Effect.fail(
        new ApiRefusedError({
          statusCode: 409,
          message: 'This plant is in the cemetery',
        })
      )
    )

    expect(result).toEqual({
      isError: true,
      text: 'This plant is in the cemetery, so Lily did not change its photo. The user can revive it in the Lily app.',
    })
  })

  it('challenges a connection without photos:write, before any download', async () => {
    const { result, sent, network } = await setPhoto(
      args(),
      fakeFileNetwork(),
      undefined,
      connectionWith(['plants:read', 'plants:write'])
    )

    expect(result.isError).toBe(true)
    expect(result.text).toContain('photos:write')
    expect(network.lookups).toEqual([])
    expect(sent).toEqual([])
  })
})

describe('the API client for a plant photo', () => {
  it('puts the photo as the multipart image of the plant', async () => {
    const requests: Request[] = []
    const layer = ApiClientLive.pipe(
      Layer.provide(FetchHttpClient.layer),
      Layer.provide(
        Layer.succeed(FetchHttpClient.Fetch, ((
          input: RequestInfo | URL,
          init?: RequestInit
        ) => {
          requests.push(new Request(input, init))
          return Promise.resolve(
            Response.json(
              Schema.encodeSync(Schema.toCodecJson(Plant))(makePlant())
            )
          )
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

    const result = await callToolOn(
      layer,
      'set_plant_photo',
      args(),
      PHOTOS,
      fileEnvironment(fakeFileNetwork())
    )

    expect(result.isError).toBe(false)
    const [request] = requests
    expect(request?.method).toBe('PUT')
    expect(request?.url).toBe(
      `http://api.test${API_PREFIX}/plants/${PLANT_ID}/image`
    )
    expect(request?.headers.get('authorization')).toBe('Bearer api-jwt')
    const form = await request?.formData()
    expect(Array.fromIterable(form?.keys() ?? [])).toEqual(['image'])
    const file = form?.get('image')
    expect(file).toBeInstanceOf(File)
    expect((file as File).type).toBe('image/jpeg')
    expect(new Uint8Array(await (file as File).arrayBuffer())).toEqual(JPEG)
  })
})
