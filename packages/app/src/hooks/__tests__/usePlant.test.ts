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
import { usePlant } from '../usePlant'

const mockedUseEffectQuery = useEffectQuery as jest.Mock

describe('usePlant', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('calls useEffectQuery with correct parameters', () => {
    mockedUseEffectQuery.mockReturnValue(mockQueryLoading())

    renderHook(() => usePlant('plant-1'), {
      wrapper: createQueryWrapper(),
    })

    expect(mockedUseEffectQuery).toHaveBeenCalledWith(
      'plants',
      'getPlant',
      { params: { id: 'plant-1' } },
      expect.objectContaining({
        enabled: true,
        staleTime: expect.any(Number),
      })
    )
  })

  it('disables query when plantId is empty', () => {
    mockedUseEffectQuery.mockReturnValue(mockQueryLoading())

    renderHook(() => usePlant(''), {
      wrapper: createQueryWrapper(),
    })

    expect(mockedUseEffectQuery).toHaveBeenCalledWith(
      'plants',
      'getPlant',
      expect.any(Object),
      expect.objectContaining({
        enabled: false,
      })
    )
  })
})
