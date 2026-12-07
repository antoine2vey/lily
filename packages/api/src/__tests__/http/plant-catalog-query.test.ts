import { BunFileSystem, BunPath } from '@effect/platform-bun'
import { createTestUser } from '@lily/api/__tests__/fixtures/users'
import { AuthenticationByUserIdLive } from '@lily/api/__tests__/mocks/auth'
import { createMockUserRepository } from '@lily/api/__tests__/mocks/user.repository'
import { Api } from '@lily/api/api'
import { PlantCatalogRepository } from '@lily/api/repositories/plant-catalog.repository'
import { PlantCatalogApiLive } from '@lily/api/services/plant-catalog/handlers'
import { API_PREFIX } from '@lily/shared'
import { Effect, Layer } from 'effect'
import { Etag, HttpPlatform, HttpRouter } from 'effect/http'
import { HttpApi, HttpApiBuilder } from 'effect/http-api'
import { afterEach, describe, expect, it } from 'vitest'

const user = createTestUser()

const PlatformLive = Layer.mergeAll(
  BunPath.layer,
  Etag.layer,
  HttpPlatform.layer
).pipe(Layer.provideMerge(BunFileSystem.layer))

const disposals: Array<() => Promise<void>> = []

afterEach(async () => {
  await Promise.all(disposals.splice(0).map((dispose) => dispose()))
})

const searchCatalog = async (encodedQuery: string) => {
  const searched: string[] = []
  const web = HttpRouter.toWebHandler(
    HttpApiBuilder.layer(HttpApi.make('Api').add(Api.groups.plantCatalog)).pipe(
      Layer.provide(PlantCatalogApiLive(Api)),
      Layer.provide(AuthenticationByUserIdLive),
      HttpRouter.provideRequest(
        Layer.mergeAll(
          Layer.succeed(
            PlantCatalogRepository,
            PlantCatalogRepository.of({
              findAll: () => Effect.succeed([]),
              search: (query) => {
                searched.push(query)
                return Effect.succeed([])
              },
              findRandomNames: () => Effect.succeed([]),
            })
          ),
          createMockUserRepository([user])
        )
      ),
      Layer.provide(PlatformLive)
    ),
    { disableLogger: true }
  )
  disposals.push(web.dispose)

  const response = await web.handler(
    new Request(
      `http://lily.test${API_PREFIX}/plant-catalog?q=${encodedQuery}`,
      {
        headers: { Authorization: `Bearer ${user.id}` },
      }
    )
  )
  return { status: response.status, searched }
}

describe('the plant catalog query', () => {
  it('refuses U+0000 with a 400 before searching', async () => {
    expect(await searchCatalog('mon%00stera')).toEqual({
      status: 400,
      searched: [],
    })
  })

  it('searches any other text', async () => {
    expect(await searchCatalog('mon%20stera')).toEqual({
      status: 200,
      searched: ['mon stera'],
    })
  })
})
