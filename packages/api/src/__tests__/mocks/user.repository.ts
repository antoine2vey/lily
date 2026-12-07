import type { UserFixture } from '@lily/api/__tests__/fixtures/users'
import {
  type FindUsersFilters,
  type IUserRepository,
  UserRepository,
} from '@lily/api/repositories/user.repository'
import type { users as usersTable } from '@lily/db/schema'
import { ZoneName } from '@lily/shared'
import { mintStoredRef } from '@lily/shared/services/file/stored-ref-mint'
import { Array, Effect, Layer, Option, pipe } from 'effect'

type UserRow = typeof usersTable.$inferSelect

export const asUserRow = (user: UserFixture): UserRow => ({
  ...user,
  image: Option.getOrNull(
    Option.map(Option.fromNullishOr(user.image), mintStoredRef)
  ),
})

export const createMockUserRepository = (
  users: UserFixture[]
): Layer.Layer<UserRepository> => {
  const rows = () => Array.map(users, asUserRow)
  const repo: IUserRepository = {
    findById: (id: string) =>
      Effect.succeed(
        pipe(
          Array.findFirst(rows(), (u) => u.id === id),
          Option.getOrNull
        )
      ),

    findByIds: (ids: ReadonlyArray<string>) =>
      Effect.succeed(Array.filter(rows(), (u) => Array.contains(ids, u.id))),

    findByEmail: (email: string) =>
      Effect.succeed(
        pipe(
          Array.findFirst(rows(), (u) => u.email === email),
          Option.getOrNull
        )
      ),

    findByUsername: (username: string) =>
      Effect.succeed(
        pipe(
          Array.findFirst(
            rows(),
            (u) => u.name?.toLowerCase() === username.toLowerCase()
          ),
          Option.getOrNull
        )
      ),

    create: (data) => {
      const newUser: UserRow = {
        id: `user-${crypto.randomUUID()}`,
        name: data.name ?? null,
        firstName: data.firstName ?? null,
        lastName: data.lastName ?? null,
        email: data.email,
        emailVerified: pipe(
          Option.fromNullishOr(data.emailVerified),
          Option.getOrElse(() => false)
        ),
        image: null,
        bio: null,
        careReminders: true,
        weeklyDigest: true,
        achievementNotifications: true,
        tips: true,
        productUpdates: false,
        ads: false,
        doNotDisturb: false,
        doNotDisturbStart: '22:00',
        doNotDisturbEnd: '07:00',
        historyViewCount: 0,
        role: 'user',
        status: 'active',
        createdAt: new Date(),
        updatedAt: new Date(),
        timezone: ZoneName.make('UTC'),
        preferredNotificationTime: '09:00',
        publicProfile: true,
        shareGrowthData: true,
        personalizedTips: true,
        language: 'en',
        weatherEnabled: false,
        latitude: null,
        longitude: null,
        temperatureUnit: 'celsius',
        deletedAt: null,
        vacationStatus: 'none',
        vacationStart: null,
        vacationEnd: null,
      }
      return Effect.succeed(newUser)
    },

    createOrGetByEmail: (data) =>
      Option.match(
        Array.findFirst(rows(), (u) => u.email === data.email),
        {
          onNone: () => repo.create(data),
          onSome: Effect.succeed,
        }
      ),

    update: (id, data) => {
      const idx = Array.findFirstIndex(users, (u) => u.id === id)
      return Option.match(idx, {
        onNone: () => Effect.succeed(null),
        onSome: (i) =>
          Effect.sync(() => {
            // Persist like the real repository so follow-up reads within
            // the same test observe the update
            const updated = { ...users[i]!, ...data, updatedAt: new Date() }
            users[i] = updated
            return asUserRow(updated)
          }),
      })
    },

    delete: (id) =>
      Effect.succeed(
        pipe(
          Array.findFirst(rows(), (u) => u.id === id),
          Option.getOrNull
        )
      ),

    findAllPaginated: (filters: FindUsersFilters) =>
      Effect.succeed(
        (() => {
          let filtered = rows()

          if (filters.role) {
            filtered = Array.filter(filtered, (u) => u.role === filters.role)
          }
          if (filters.status) {
            filtered = Array.filter(
              filtered,
              (u) => u.status === filters.status
            )
          }
          if (filters.search) {
            const search = filters.search.toLowerCase()
            filtered = Array.filter(
              filtered,
              (u) =>
                u.email.toLowerCase().includes(search) ||
                (u.name?.toLowerCase().includes(search) ?? false)
            )
          }

          const offset = (filters.page - 1) * filters.limit
          return filtered.slice(offset, offset + filters.limit)
        })()
      ),

    countUsers: (filters) =>
      Effect.succeed(
        (() => {
          let filtered = rows()

          if (filters.role) {
            filtered = Array.filter(filtered, (u) => u.role === filters.role)
          }
          if (filters.status) {
            filtered = Array.filter(
              filtered,
              (u) => u.status === filters.status
            )
          }
          if (filters.search) {
            const search = filters.search.toLowerCase()
            filtered = Array.filter(
              filtered,
              (u) =>
                u.email.toLowerCase().includes(search) ||
                (u.name?.toLowerCase().includes(search) ?? false)
            )
          }

          return filtered.length
        })()
      ),

    updateRole: (id, role) => {
      const userOption = Array.findFirst(rows(), (u) => u.id === id)
      return Option.match(userOption, {
        onNone: () => Effect.succeed(null),
        onSome: (user) =>
          Effect.succeed({ ...user, role, updatedAt: new Date() }),
      })
    },

    updateStatus: (id, status) => {
      const userOption = Array.findFirst(rows(), (u) => u.id === id)
      return Option.match(userOption, {
        onNone: () => Effect.succeed(null),
        onSome: (user) =>
          Effect.succeed({ ...user, status, updatedAt: new Date() }),
      })
    },

    findWeatherEnabled: Effect.sync(() =>
      Array.filter(
        rows(),
        (u) =>
          u.weatherEnabled === true &&
          u.latitude !== null &&
          u.longitude !== null
      )
    ),

    softDelete: (id: string) => {
      const userOption = Array.findFirst(rows(), (u) => u.id === id)
      return Option.match(userOption, {
        onNone: () => Effect.succeed(null),
        onSome: (user) =>
          Effect.succeed({
            ...user,
            status: 'pending_deletion' as const,
            deletedAt: new Date(),
            updatedAt: new Date(),
          }),
      })
    },

    findExpiredDeletions: () => Effect.succeed([]),
  }

  return Layer.succeed(UserRepository, repo)
}
