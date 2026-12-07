import { CanopyOnPostgresLive } from '@lily/api/__tests__/integration/canopy-layers'
import { MockAlerterLive } from '@lily/api/__tests__/mocks/alerter'
import { createMockEventBus } from '@lily/api/__tests__/mocks/event-bus'
import { createMockFileService } from '@lily/api/__tests__/mocks/file.service'
import { createMockFileSystem } from '@lily/api/__tests__/mocks/file-system'
import { createMockGCSService } from '@lily/api/__tests__/mocks/gcs.service'
import { createMockLimitChecker } from '@lily/api/__tests__/mocks/limit-checker'
import { createMockMessageQueue } from '@lily/api/__tests__/mocks/message-queue'
import { createMockPushService } from '@lily/api/__tests__/mocks/push.service'
import { createMockRateLimiterService } from '@lily/api/__tests__/mocks/rate-limiter.service'
import { createMockStoredRefRepository } from '@lily/api/__tests__/mocks/stored-ref.repository'
import { createMockWeatherRepository } from '@lily/api/__tests__/mocks/weather.repository'
import { createMockWeatherCache } from '@lily/api/__tests__/mocks/weather-cache'
import { createMockWeatherProvider } from '@lily/api/__tests__/mocks/weather-provider'
import { Api } from '@lily/api/api'
import { CareReadsLive } from '@lily/api/contexts/care'
import { ReminderStoreLive } from '@lily/api/contexts/reminders'
import { ActivityPushTokenRepositoryLive } from '@lily/api/repositories/activity-push-token.repository'
import { CanopyRepositoryLive } from '@lily/api/repositories/canopy.repository'
import {
  CareLogRepository,
  CareLogRepositoryLive,
} from '@lily/api/repositories/care-log.repository'
import { CarePlanRepositoryLive } from '@lily/api/repositories/care-plan.repository'
import { CareScheduleRepositoryLive } from '@lily/api/repositories/care-schedule.repository'
import { DeadLetterRepositoryLive } from '@lily/api/repositories/dead-letter.repository'
import { DelegationRepositoryLive } from '@lily/api/repositories/delegation.repository'
import {
  DeviceTokenRepository,
  DeviceTokenRepositoryLive,
} from '@lily/api/repositories/device-token.repository'
import {
  NotificationRepository,
  NotificationRepositoryLive,
} from '@lily/api/repositories/notification.repository'
import { NotificationDeliveryLive } from '@lily/api/repositories/notification-delivery.repository'
import { PlantRepositoryLive } from '@lily/api/repositories/plant.repository'
import {
  RefreshTokenRepository,
  RefreshTokenRepositoryLive,
} from '@lily/api/repositories/refresh-token.repository'
import { RoomRepositoryLive } from '@lily/api/repositories/room.repository'
import { SubscriptionRepositoryLive } from '@lily/api/repositories/subscription.repository'
import {
  UserRepository,
  UserRepositoryLive,
} from '@lily/api/repositories/user.repository'
import { AuthenticationBase } from '@lily/api/services/auth/middleware.impl'
import { JWTService, JWTServiceLive } from '@lily/api/services/jwt/service'
import { UsersApiLive } from '@lily/api/services/user/handlers'
import { DrizzleLive, PgLive } from '@lily/db'
import * as schema from '@lily/db/schema'
import { API_PREFIX, ZoneName } from '@lily/shared'
import type { Scope } from '@lily/shared/auth'
import type { UserSettingsUpdateRequest } from '@lily/shared/user'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { ConfigProvider, Effect, FileSystem, Layer, Option, Path } from 'effect'
import { Etag, HttpPlatform, HttpRouter } from 'effect/http'
import { HttpApi, HttpApiBuilder } from 'effect/http-api'
import * as SqlClient from 'effect/sql/SqlClient'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const { Pool } = pg

const JwtLive = JWTServiceLive.pipe(
  Layer.provide(
    ConfigProvider.layer(
      ConfigProvider.fromUnknown({
        JWT_SECRET: 'connection-settings-test-secret',
      })
    )
  )
)

const BaseLive = Layer.mergeAll(
  ActivityPushTokenRepositoryLive,
  CanopyRepositoryLive,
  CareLogRepositoryLive,
  CarePlanRepositoryLive,
  CareScheduleRepositoryLive,
  CareReadsLive,
  DelegationRepositoryLive,
  DeviceTokenRepositoryLive,
  NotificationRepositoryLive,
  NotificationDeliveryLive,
  ReminderStoreLive,
  PlantRepositoryLive,
  RefreshTokenRepositoryLive,
  RoomRepositoryLive,
  DeadLetterRepositoryLive,
  SubscriptionRepositoryLive,
  UserRepositoryLive
).pipe(Layer.provideMerge(DrizzleLive), Layer.provideMerge(PgLive))

const UsersOverHttpApi = HttpApi.make('Api').add(Api.groups.users)

const HttpPlatformLive = Layer.mergeAll(
  Path.layer,
  Etag.layer,
  HttpPlatform.layer
).pipe(Layer.provideMerge(FileSystem.layerNoop({})))

/**
 * The real `users` group behind the real `Authentication`, on Postgres. The
 * handlers read their services per request, so the layer hands each one on.
 */
const usersOverHttp = () =>
  HttpRouter.toWebHandler(
    HttpApiBuilder.layer(UsersOverHttpApi).pipe(
      Layer.provide(UsersApiLive(Api)),
      Layer.provide(AuthenticationBase),
      Layer.provide(JwtLive),
      HttpRouter.provideRequest(
        Layer.mergeAll(
          CanopyOnPostgresLive.pipe(
            Layer.provide(
              Layer.mergeAll(
                createMockWeatherProvider(),
                createMockWeatherCache(),
                createMockWeatherRepository()
              )
            )
          ),
          Layer.effect(UserRepository, UserRepository),
          Layer.effect(CareLogRepository, CareLogRepository),
          Layer.effect(NotificationRepository, NotificationRepository),
          Layer.effect(DeviceTokenRepository, DeviceTokenRepository),
          Layer.effect(RefreshTokenRepository, RefreshTokenRepository),
          Layer.effect(SqlClient.SqlClient, SqlClient.SqlClient),
          createMockStoredRefRepository({}),
          createMockGCSService(),
          createMockFileService,
          createMockFileSystem(),
          createMockRateLimiterService()
        )
      ),
      Layer.provide(
        Layer.mergeAll(
          createMockEventBus(),
          createMockLimitChecker(),
          createMockMessageQueue(),
          createMockPushService(),
          createMockRateLimiterService(),
          MockAlerterLive
        )
      ),
      Layer.provide(BaseLive),
      Layer.provide(HttpPlatformLive)
    ),
    { disableLogger: true }
  )

const REMINDER_SETTINGS = {
  notifications: {
    careReminders: false,
    doNotDisturb: true,
    doNotDisturbStart: '21:00',
    doNotDisturbEnd: '08:00',
  },
  preferredNotificationTime: '08:30',
} satisfies UserSettingsUpdateRequest

describe.skipIf(!process.env.DATABASE_URL_TEST)(
  'Settings a connection may change over HTTP - Integration',
  () => {
    let pool: pg.Pool
    let db: ReturnType<typeof drizzle>
    let userId: string
    let web: ReturnType<typeof usersOverHttp>

    const tokenFor = (scopes?: readonly [Scope, ...Scope[]]) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const jwt = yield* JWTService
          return yield* jwt.signAccessToken({
            userId,
            email: 'settings@example.com',
            role: 'user',
            status: 'active',
            scopes: Option.fromNullishOr(scopes),
          })
        }).pipe(Effect.provide(JwtLive))
      )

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
      const body: unknown = await response.json().catch(() => null)
      return {
        status: response.status,
        challenge: response.headers.get('www-authenticate'),
        body,
      }
    }

    const storedUser = async () => {
      const [row] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, userId))
      return row
    }

    beforeAll(async () => {
      pool = new Pool({ connectionString: process.env.DATABASE_URL_TEST })
      db = drizzle(pool, { schema })
      web = usersOverHttp()
    })

    beforeEach(async () => {
      for (const table of ['outbox', 'notifications', 'plants', 'users']) {
        await db.execute(
          sql.raw(`TRUNCATE TABLE ${table} RESTART IDENTITY CASCADE`)
        )
      }
      const [user] = await db
        .insert(schema.users)
        .values({
          email: 'settings@example.com',
          name: 'settings',
          emailVerified: true,
          role: 'user',
          status: 'active',
          timezone: ZoneName.make('UTC'),
          careReminders: true,
          preferredNotificationTime: '09:00',
          publicProfile: false,
        })
        .returning()
      if (!user) throw new Error('Failed to create user')
      userId = user.id
    })

    afterAll(async () => {
      await web.dispose()
      await pool.end()
    })

    it('lets the app change reminder, profile and privacy settings in one request', async () => {
      const result = await putSettings(await tokenFor(), {
        ...REMINDER_SETTINGS,
        bio: 'Grows ferns',
        language: 'fr',
        privacy: { publicProfile: true },
      })

      expect(result).toMatchObject({ status: 200, challenge: null })
      expect(await storedUser()).toMatchObject({
        careReminders: false,
        doNotDisturb: true,
        doNotDisturbStart: '21:00',
        doNotDisturbEnd: '08:00',
        preferredNotificationTime: '08:30',
        bio: 'Grows ferns',
        language: 'fr',
        publicProfile: true,
      })
    })

    it('lets a connection with account:write change the reminder settings', async () => {
      const result = await putSettings(
        await tokenFor(['account:write']),
        REMINDER_SETTINGS
      )

      expect(result).toEqual({
        status: 200,
        challenge: null,
        body: REMINDER_SETTINGS,
      })
      expect(await storedUser()).toMatchObject({
        careReminders: false,
        doNotDisturb: true,
        doNotDisturbStart: '21:00',
        doNotDisturbEnd: '08:00',
        preferredNotificationTime: '08:30',
      })
    })

    it('answers an empty request from a connection with no setting, so account:write reads no email', async () => {
      const result = await putSettings(await tokenFor(['account:write']), {})

      expect(result).toEqual({ status: 200, challenge: null, body: {} })
    })

    it('answers the app with every setting', async () => {
      const result = await putSettings(await tokenFor(), {})

      expect(result).toMatchObject({
        status: 200,
        body: {
          email: 'settings@example.com',
          preferredNotificationTime: '09:00',
        },
      })
    })

    it('refuses a connection that makes the profile public, and writes nothing', async () => {
      const before = await storedUser()

      const result = await putSettings(await tokenFor(['account:write']), {
        privacy: { publicProfile: true },
      })

      expect(result).toEqual({
        status: 403,
        challenge: 'Bearer error="insufficient_scope"',
        body: {
          _tag: 'InsufficientScopeError',
          message: 'A connected client cannot change privacy.publicProfile',
          required: 'app-only',
        },
      })
      expect(await storedUser()).toEqual(before)
    })

    it('writes no reminder setting from a request a connection is refused', async () => {
      const before = await storedUser()

      const result = await putSettings(await tokenFor(['account:write']), {
        ...REMINDER_SETTINGS,
        privacy: { publicProfile: true },
      })

      expect(result).toMatchObject({
        status: 403,
        body: { _tag: 'InsufficientScopeError', required: 'app-only' },
      })
      expect(await storedUser()).toEqual(before)
    })
  }
)
