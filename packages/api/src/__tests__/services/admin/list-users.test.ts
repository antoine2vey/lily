import {
  mockAdminUser,
  mockSuspendedUser,
  mockUsers,
} from '@lily/api/__tests__/fixtures/users'
import { createMockUserRepository } from '@lily/api/__tests__/mocks/user.repository'
import { listUsers } from '@lily/api/services/admin/endpoints/list-users'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

const allUsers = [...mockUsers, mockAdminUser, mockSuspendedUser]

describe('listUsers', () => {
  it('should filter users by role', async () => {
    const result = await Effect.runPromise(
      listUsers({ page: '1', limit: '20', role: 'admin' }).pipe(
        Effect.provide(createMockUserRepository(allUsers))
      )
    )

    expect(result.items).toHaveLength(1)
    const firstItem = result.items[0]
    expect(firstItem).toBeDefined()
    expect(firstItem?.role).toBe('admin')
  })

  it('should filter users by status', async () => {
    const result = await Effect.runPromise(
      listUsers({ page: '1', limit: '20', status: 'suspended' }).pipe(
        Effect.provide(createMockUserRepository(allUsers))
      )
    )

    expect(result.items).toHaveLength(1)
    const firstItem = result.items[0]
    expect(firstItem).toBeDefined()
    expect(firstItem?.status).toBe('suspended')
  })

  it('should search users by email', async () => {
    const result = await Effect.runPromise(
      listUsers({ page: '1', limit: '20', search: 'admin' }).pipe(
        Effect.provide(createMockUserRepository(allUsers))
      )
    )

    expect(result.items).toHaveLength(1)
    const firstItem = result.items[0]
    expect(firstItem).toBeDefined()
    expect(firstItem?.email).toContain('admin')
  })
})
