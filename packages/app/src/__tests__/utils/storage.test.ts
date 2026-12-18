import { Effect, Exit } from 'effect'
import * as SecureStore from 'expo-secure-store'
import {
  clearAuthStorage,
  storeAccessToken,
  storeRefreshToken,
  storeUserEmail,
} from '@/utils/storage'

// The expo-secure-store is mocked in the test setup
const mockSetItemAsync = SecureStore.setItemAsync as jest.MockedFunction<
  typeof SecureStore.setItemAsync
>
const mockDeleteItemAsync = SecureStore.deleteItemAsync as jest.MockedFunction<
  typeof SecureStore.deleteItemAsync
>

describe('Storage Utilities', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  describe('storeAccessToken', () => {
    it('should store access token successfully', async () => {
      mockSetItemAsync.mockResolvedValueOnce(undefined)

      const result = await Effect.runPromiseExit(
        storeAccessToken('test-access-token')
      )

      expect(Exit.isSuccess(result)).toBe(true)
      expect(mockSetItemAsync).toHaveBeenCalledWith(
        'lily_access_token',
        'test-access-token',
        { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK }
      )
    })
  })

  describe('storeRefreshToken', () => {
    it('should store refresh token successfully', async () => {
      mockSetItemAsync.mockResolvedValueOnce(undefined)

      const result = await Effect.runPromiseExit(
        storeRefreshToken('test-refresh-token')
      )

      expect(Exit.isSuccess(result)).toBe(true)
      expect(mockSetItemAsync).toHaveBeenCalledWith(
        'lily_refresh_token',
        'test-refresh-token',
        { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK }
      )
    })
  })

  describe('storeUserEmail', () => {
    it('should store user email successfully', async () => {
      mockSetItemAsync.mockResolvedValueOnce(undefined)

      const result = await Effect.runPromiseExit(
        storeUserEmail('user@example.com')
      )

      expect(Exit.isSuccess(result)).toBe(true)
      expect(mockSetItemAsync).toHaveBeenCalledWith(
        'lily_user_email',
        'user@example.com',
        { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK }
      )
    })
  })

  describe('clearAuthStorage', () => {
    it('should clear all auth storage items', async () => {
      mockDeleteItemAsync.mockResolvedValue(undefined)

      const result = await Effect.runPromiseExit(clearAuthStorage)

      expect(Exit.isSuccess(result)).toBe(true)
      expect(mockDeleteItemAsync).toHaveBeenCalledTimes(4)
      expect(mockDeleteItemAsync).toHaveBeenCalledWith('lily_access_token')
      expect(mockDeleteItemAsync).toHaveBeenCalledWith('lily_refresh_token')
      expect(mockDeleteItemAsync).toHaveBeenCalledWith('lily_user_email')
      expect(mockDeleteItemAsync).toHaveBeenCalledWith('lily_user_profile')
    })
  })
})
