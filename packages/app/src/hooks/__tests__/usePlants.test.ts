import { renderHook } from '@testing-library/react-native'
import {
  createQueryWrapper,
  mockQueryLoading,
} from '@/__tests__/utils/query-helpers'

// Mock the client
jest.mock('@/utils/client', () => ({
  useEffectQuery: jest.fn(),
}))

import { useEffectQuery } from '@/utils/client'
import { usePlants } from '../usePlants'

const mockedUseEffectQuery = useEffectQuery as jest.Mock

describe('usePlants', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('calls useEffectQuery with correct parameters', () => {
    mockedUseEffectQuery.mockReturnValue(mockQueryLoading())

    renderHook(() => usePlants(), {
      wrapper: createQueryWrapper(),
    })

    expect(mockedUseEffectQuery).toHaveBeenCalledWith(
      'plants',
      'getPlants',
      expect.objectContaining({
        query: expect.objectContaining({
          page: '1',
          limit: '20',
          filter: 'all',
          sort: 'added',
        }),
      }),
      expect.any(Object)
    )
  })

  it('accepts custom pagination params', () => {
    mockedUseEffectQuery.mockReturnValue(mockQueryLoading())

    renderHook(() => usePlants({ page: '2', limit: '10' }), {
      wrapper: createQueryWrapper(),
    })

    expect(mockedUseEffectQuery).toHaveBeenCalledWith(
      'plants',
      'getPlants',
      expect.objectContaining({
        query: expect.objectContaining({
          page: '2',
          limit: '10',
        }),
      }),
      expect.any(Object)
    )
  })
})
