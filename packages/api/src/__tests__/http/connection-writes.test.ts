import { BunFileSystem, BunPath } from '@effect/platform-bun'
import { createTestPlant } from '@lily/api/__tests__/fixtures/plants'
import { mockUsers } from '@lily/api/__tests__/fixtures/users'
import { createInMemoryAbsence } from '@lily/api/__tests__/mocks/absence'
import { createMockAiService } from '@lily/api/__tests__/mocks/ai.service'
import { createInMemoryCanopy } from '@lily/api/__tests__/mocks/canopy'
import { createMockCanopyRepository } from '@lily/api/__tests__/mocks/canopy.repository'
import { createInMemoryCare } from '@lily/api/__tests__/mocks/care'
import { createMockCareLogRepository } from '@lily/api/__tests__/mocks/care-log.repository'
import { createMockCareReads } from '@lily/api/__tests__/mocks/care-reads'
import { createMockDelegationRepository } from '@lily/api/__tests__/mocks/delegation.repository'
import { createMockDeviceTokenRepository } from '@lily/api/__tests__/mocks/device-token.repository'
import { createMockEventBus } from '@lily/api/__tests__/mocks/event-bus'
import { createMockFileService } from '@lily/api/__tests__/mocks/file.service'
import { createInMemoryGCS } from '@lily/api/__tests__/mocks/gcs.service'
import { MockLimitCheckerLive } from '@lily/api/__tests__/mocks/limit-checker'
import { notificationMocks } from '@lily/api/__tests__/mocks/notification-table'
import { DeliveringOutboxLive } from '@lily/api/__tests__/mocks/outbox'
import { createMockPlantRepository } from '@lily/api/__tests__/mocks/plant.repository'
import { createMockRareIdentificationRepository } from '@lily/api/__tests__/mocks/rare-identification.repository'
import { createMockRateLimiterService } from '@lily/api/__tests__/mocks/rate-limiter.service'
import { createMockRefreshTokenRepository } from '@lily/api/__tests__/mocks/refresh-token.repository'
import { createMockRoomRepository } from '@lily/api/__tests__/mocks/room.repository'
import { createMockScanRepository } from '@lily/api/__tests__/mocks/scan.repository'
import { MockSqlClientLive } from '@lily/api/__tests__/mocks/sql-client'
import { createMockStoredRefRepository } from '@lily/api/__tests__/mocks/stored-ref.repository'
import { createMockUsageTracker } from '@lily/api/__tests__/mocks/usage-tracker'
import { createMockUserRepository } from '@lily/api/__tests__/mocks/user.repository'
import { Api } from '@lily/api/api'
import { AuthenticationBase } from '@lily/api/services/auth/middleware.impl'
import { JWTService, JWTServiceLive } from '@lily/api/services/jwt/service'
import { PlantsApiLive } from '@lily/api/services/plants/handlers'
import { UsersApiLive } from '@lily/api/services/user/handlers'
import { API_PREFIX } from '@lily/shared'
import type { Scope } from '@lily/shared/auth'
import { ConfigProvider, Effect, Layer, Option } from 'effect'
import { Etag, HttpPlatform, HttpRouter } from 'effect/http'
import { HttpApi, HttpApiBuilder } from 'effect/http-api'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const userId = 'user-1'

const JwtLive = JWTServiceLive.pipe(
  Layer.provide(
    ConfigProvider.layer(
      ConfigProvider.fromUnknown({ JWT_SECRET: 'connection-writes-secret' })
    )
  )
)

const RealAuthenticationLive = AuthenticationBase.pipe(
  Layer.provide(JwtLive),
  Layer.provide(createMockUserRepository([...mockUsers]))
)

const PlatformLive = Layer.mergeAll(
  BunPath.layer,
  Etag.layer,
  HttpPlatform.layer
).pipe(Layer.provideMerge(BunFileSystem.layer))

/** An app token without `scopes`, or a connection token with them. */
const tokenFor = (scopes?: readonly [Scope, ...Scope[]]) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const jwt = yield* JWTService
      return yield* jwt.signAccessToken({
        userId,
        email: 'test@example.com',
        role: 'user',
        status: 'active',
        scopes: Option.fromNullishOr(scopes),
      })
    }).pipe(Effect.provide(JwtLive))
  )

describe('a plant picture sent by a connection, through Authentication', () => {
  const plant = createTestPlant({ id: crypto.randomUUID(), userId })
  const rows = [plant]
  const gcs = createInMemoryGCS()
  const makeHandler = () =>
    HttpRouter.toWebHandler(
      HttpApiBuilder.layer(HttpApi.make('Api').add(Api.groups.plants)).pipe(
        Layer.provide(PlantsApiLive(Api)),
        Layer.provide(RealAuthenticationLive),
        HttpRouter.provideRequest(
          Layer.mergeAll(
            createMockStoredRefRepository(),
            createMockRoomRepository([]),
            createMockPlantRepository({
              plants: rows,
              sharesPlantsArray: true,
            }),
            createMockCanopyRepository(),
            createMockRareIdentificationRepository([]),
            gcs.layer,
            createMockEventBus(),
            createInMemoryCanopy().layer,
            MockLimitCheckerLive,
            createInMemoryCare([], { plantRows: rows }).layer,
            createMockAiService(),
            createMockDelegationRepository({}),
            createMockFileService,
            createMockScanRepository,
            createMockUsageTracker({ limitReached: false }),
            BunFileSystem.layer
          )
        ),
        Layer.provide(PlatformLive)
      ),
      { disableLogger: true }
    )
  let web: ReturnType<typeof makeHandler>

  const putWithPicture = async (token: string) => {
    const form = new FormData()
    form.append('data', JSON.stringify({ name: 'Renamed' }))
    form.append(
      'image',
      new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'fern.jpg', {
        type: 'image/jpeg',
      })
    )
    const response = await web.handler(
      new Request(`http://lily.test${API_PREFIX}/plants/${plant.id}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      })
    )
    return {
      status: response.status,
      challenge: response.headers.get('www-authenticate'),
      body: await response.json().catch(() => null),
    }
  }

  beforeAll(() => {
    web = makeHandler()
  })

  afterAll(async () => {
    await web.dispose()
  })

  it('refuses the picture from a plants:write connection, and keeps the plant as it was', async () => {
    const result = await putWithPicture(
      await tokenFor(['plants:read', 'plants:write'])
    )

    expect(result).toEqual({
      status: 403,
      challenge: 'Bearer error="insufficient_scope"',
      body: {
        _tag: 'InsufficientScopeError',
        message: 'A connected client cannot change the picture of a plant',
        required: 'app-only',
      },
    })
    expect(rows[0]?.name).toBe(plant.name)
  })

  it('takes the picture from the app', async () => {
    const result = await putWithPicture(await tokenFor())

    expect(result.status, JSON.stringify(result.body)).toBe(200)
    expect(rows[0]?.name).toBe('Renamed')
    expect(rows[0]?.imageUrl).not.toBe(plant.imageUrl)
  })
})

describe('a settings write, through Authentication', () => {
  const makeHandler = () =>
    HttpRouter.toWebHandler(
      HttpApiBuilder.layer(HttpApi.make('Api').add(Api.groups.users)).pipe(
        Layer.provide(UsersApiLive(Api)),
        Layer.provide(RealAuthenticationLive),
        HttpRouter.provideRequest(
          DeliveringOutboxLive.pipe(
            Layer.provideMerge(
              notificationMocks([]).over(
                Layer.mergeAll(
                  createMockDelegationRepository(),
                  MockSqlClientLive,
                  createMockCanopyRepository(),
                  createMockRateLimiterService(),
                  createMockUserRepository([...mockUsers]),
                  createMockPlantRepository({ plants: [] }),
                  createMockCareLogRepository([]),
                  createInMemoryAbsence().layer,
                  createInMemoryCanopy().layer,
                  createMockDeviceTokenRepository([]),
                  createMockRefreshTokenRepository(),
                  createMockStoredRefRepository(),
                  createInMemoryGCS().layer,
                  createMockFileService,
                  BunFileSystem.layer
                )
              )
            )
          )
        ),
        Layer.provide(createMockCareReads()),
        Layer.provide(PlatformLive)
      ),
      { disableLogger: true }
    )
  let web: ReturnType<typeof makeHandler>

  const putSettings = async (token: string, settings: unknown) => {
    const response = await web.handler(
      new Request(`http://lily.test${API_PREFIX}/users/settings`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(settings),
      })
    )
    return {
      status: response.status,
      body: await response.json().catch(() => null),
    }
  }

  beforeAll(() => {
    web = makeHandler()
  })

  afterAll(async () => {
    await web.dispose()
  })

  it('answers an account:write connection with only the keys it sent', async () => {
    const result = await putSettings(await tokenFor(['account:write']), {
      notifications: { doNotDisturb: true },
      preferredNotificationTime: '07:45',
    })

    expect(result).toEqual({
      status: 200,
      body: {
        notifications: { doNotDisturb: true },
        preferredNotificationTime: '07:45',
      },
    })
  })

  it('answers an empty write from a connection with nothing, so no email', async () => {
    expect(await putSettings(await tokenFor(['account:write']), {})).toEqual({
      status: 200,
      body: {},
    })
  })

  it('answers the app with every setting', async () => {
    const result = await putSettings(await tokenFor(), {
      preferredNotificationTime: '07:45',
    })

    expect(result).toMatchObject({
      status: 200,
      body: {
        email: mockUsers[0]?.email,
        preferredNotificationTime: '07:45',
        notifications: { doNotDisturbStart: expect.any(String) },
      },
    })
  })
})
