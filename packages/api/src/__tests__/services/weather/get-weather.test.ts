import { mockUser1 } from '@lily/api/__tests__/fixtures/users'
import { mockForecast } from '@lily/api/__tests__/fixtures/weather'
import { createMockUserRepository } from '@lily/api/__tests__/mocks/user.repository'
import { createMockWeatherRepository } from '@lily/api/__tests__/mocks/weather.repository'
import { createMockWeatherCache } from '@lily/api/__tests__/mocks/weather-cache'
import { createMockWeatherProvider } from '@lily/api/__tests__/mocks/weather-provider'
import { CurrentUser } from '@lily/api/services/auth/middleware.types'
import { getWeatherForUser } from '@lily/api/services/weather/endpoints/get-weather'
import { failureOf } from '@lily/shared/testing'
import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

describe('getWeatherForUser', () => {
  it('should fail with WeatherNotAvailableError when user has no location', async () => {
    const layers = Layer.mergeAll(
      Layer.succeed(CurrentUser, {
        id: mockUser1.id,
        email: mockUser1.email,
        name: mockUser1.name,

        firstName: null,

        lastName: null,
        createdAt: mockUser1.createdAt,
        updatedAt: mockUser1.updatedAt,
        role: mockUser1.role,
        status: mockUser1.status,
      }),
      createMockUserRepository([mockUser1]), // weatherEnabled = false
      createMockWeatherCache(),
      createMockWeatherProvider(mockForecast),
      createMockWeatherRepository()
    )

    const result = await Effect.runPromiseExit(
      getWeatherForUser.pipe(Effect.provide(layers))
    )

    expect(failureOf(result)._tag).toBe('WeatherNotAvailableError')
  })

  it.each([
    { place: 'on the equator', latitude: 0, longitude: 2.35 },
    { place: 'on the prime meridian', latitude: 51.48, longitude: 0 },
  ])(
    'returns the forecast for a user $place',
    async ({ latitude, longitude }) => {
      const weatherUser = {
        ...mockUser1,
        weatherEnabled: true,
        latitude,
        longitude,
      }
      const layers = Layer.mergeAll(
        Layer.succeed(CurrentUser, {
          id: weatherUser.id,
          email: weatherUser.email,
          name: weatherUser.name,
          firstName: null,
          lastName: null,
          createdAt: weatherUser.createdAt,
          updatedAt: weatherUser.updatedAt,
          role: weatherUser.role,
          status: weatherUser.status,
        }),
        createMockUserRepository([weatherUser]),
        createMockWeatherCache(mockForecast),
        createMockWeatherProvider(mockForecast),
        createMockWeatherRepository()
      )

      const result = await Effect.runPromise(
        getWeatherForUser.pipe(Effect.provide(layers))
      )

      expect(result.daily.length).toBe(7)
    }
  )
})
