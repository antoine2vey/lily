import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native'
import { Result } from 'effect'
import { toast } from 'sonner-native'
import { scheduleOfMovedOwner } from '@/__tests__/fixtures/moved-owner'
import { mockPlants } from '@/__tests__/fixtures/plants'
import { mockIsoStringAgo, mockIsoStringFuture } from '@/__tests__/utils/dates'
import {
  createQueryWrapper,
  type MockMutateOptions,
  mockSettle,
} from '@/__tests__/utils/query-helpers'

// Mock dependencies
jest.mock('sonner-native', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
    dismiss: jest.fn(),
  },
}))

jest.mock('expo-router', () => ({
  useLocalSearchParams: jest.fn(() => ({
    plantId: '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b',
  })),
  useRouter: jest.fn(() => ({
    back: jest.fn(),
    push: jest.fn(),
  })),
}))

jest.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    state: { _tag: 'Authenticated', user: { id: 'user-1' }, accessToken: 't' },
  }),
}))

const mockCanopy: { current: unknown } = { current: null }
jest.mock('@/hooks/useMyCanopy', () => ({
  useMyCanopy: () => ({ data: { canopy: mockCanopy.current } }),
}))

jest.mock('@/hooks/usePlantCanopyActions', () => ({
  useSharePlantWithCanopy: () => ({ mutate: jest.fn() }),
  useUnsharePlant: () => ({ mutate: jest.fn() }),
  useSetPlantMuted: () => ({ mutate: jest.fn() }),
}))

jest.mock('@/utils/client', () => ({
  useEffectQuery: jest.fn(),
  useEffectMutation: jest.fn(),
}))

jest.mock('@/hooks/useUploadPhoto', () => ({
  useUploadPhoto: () => ({
    mutate: jest.fn(),
    isPending: false,
  }),
}))

jest.mock('@/hooks/useCarePlant', () => ({ useCarePlant: jest.fn() }))

const mockDeleteResult = {
  current: Result.succeed({}) as Result.Result<unknown, unknown>,
}
jest.mock('@/hooks/useDeletePlant', () => ({
  useDeletePlant: () => ({
    isPending: false,
    mutate: (_vars: unknown, opts?: MockMutateOptions) =>
      mockSettle(mockDeleteResult.current, opts),
  }),
}))

jest.mock('@/hooks/useCarePlans', () => ({
  usePlantCarePlans: () => ({ data: undefined, isLoading: false }),
}))

jest.mock('@/hooks/useCarePlanStepActions', () => ({
  useCarePlanStepActions: () => ({
    pendingStepIds: new Set<string>(),
    toggleStep: jest.fn(),
    undoStep: jest.fn(),
  }),
}))

jest.mock('@/hooks/useMarkPlantDead', () => ({
  useMarkPlantDead: () => ({
    mutate: jest.fn(),
    isPending: false,
  }),
}))

jest.mock('@/hooks/useRevivePlant', () => ({
  useRevivePlant: () => ({
    mutate: jest.fn(),
    isPending: false,
  }),
}))

jest.mock('@/hooks/useDeletePhoto', () => ({
  useDeletePhoto: () => ({
    mutate: jest.fn(),
    isPending: false,
  }),
}))

jest.mock('@/hooks/useUpdatePlant', () => ({
  useUpdatePlant: () => ({
    mutate: jest.fn(),
    isPending: false,
  }),
}))

jest.mock('@/hooks/useCorrectCareDates', () => ({
  useCorrectCareDates: () => ({
    mutate: jest.fn(),
    isPending: false,
  }),
}))

import { useCarePlant } from '@/hooks/useCarePlant'
import { useEffectMutation, useEffectQuery } from '@/utils/client'
import { PlantDetailScreen } from '../PlantDetailScreen'

const mockedUseEffectQuery = useEffectQuery as jest.Mock
const mockedUseEffectMutation = useEffectMutation as jest.Mock
const mockedUseCarePlant = useCarePlant as jest.Mock
const actualClient: typeof import('@/utils/client') =
  jest.requireActual('@/utils/client')
const actualCarePlant: typeof import('@/hooks/useCarePlant') =
  jest.requireActual('@/hooks/useCarePlant')
const idleMutation = () => ({ mutate: jest.fn(), isPending: false })

describe('PlantDetailScreen', () => {
  const mockPlant = {
    ...mockPlants[0]!,
    health: 'HEALTHY',
    lightingRating: 70,
    wateringRating: 50,
    humidityRating: 50,
    schedules: [
      {
        careType: 'watering' as const,
        frequencyDays: 7,
        lastCareAt: new Date('2024-01-10'),
        nextCareAt: new Date(mockIsoStringFuture(2, 'days')),
      },
      {
        careType: 'fertilization' as const,
        frequencyDays: 30,
        lastCareAt: new Date('2024-01-01'),
        nextCareAt: new Date(mockIsoStringFuture(14, 'days')),
      },
    ],
  }

  beforeEach(() => {
    jest.clearAllMocks()
    mockCanopy.current = null
    mockedUseEffectMutation.mockImplementation(idleMutation)
    mockedUseCarePlant.mockImplementation(idleMutation)
    mockDeleteResult.current = Result.succeed({})
  })

  it('shows loading skeleton when loading', () => {
    jest.useFakeTimers()
    mockedUseEffectQuery.mockReturnValue({
      data: undefined,
      isLoading: true,
      error: null,
      refetch: jest.fn(),
    })

    render(<PlantDetailScreen />)

    // Skeleton is delayed by 300ms to avoid flashing on fast responses
    act(() => {
      jest.advanceTimersByTime(300)
    })

    expect(screen.getByTestId('plant-detail-skeleton')).toBeTruthy()
    jest.useRealTimers()
  })

  it('shows error state when error occurs', () => {
    mockedUseEffectQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error('Failed to load'),
      refetch: jest.fn(),
    })

    render(<PlantDetailScreen />)

    expect(screen.getByTestId('plant-detail-error')).toBeTruthy()
    expect(screen.getByText('Failed to load plant')).toBeTruthy()
    expect(screen.getByText('Try Again')).toBeTruthy()
  })

  it("shows each care's stored due day after the owner changed timezone", () => {
    mockedUseEffectQuery.mockReturnValue({
      data: {
        ...mockPlant,
        schedules: [
          scheduleOfMovedOwner('watering', '2024-01-17', 1),
          scheduleOfMovedOwner('fertilization', '2024-01-18', 2),
          scheduleOfMovedOwner('misting', '2024-01-19', 3),
          scheduleOfMovedOwner('repotting', '2024-01-20', 4),
        ],
      },
      isLoading: false,
      error: null,
      refetch: jest.fn(),
    })

    render(<PlantDetailScreen />)

    const nextDateOf = (card: string) =>
      within(screen.getByTestId(card)).getByText(/^Next: /).props.children

    expect(nextDateOf('care-card-watering')).toBe('Next: Wednesday')
    expect(nextDateOf('care-card-fertilizing')).toBe('Next: Thursday')
    expect(nextDateOf('care-card-misting')).toBe('Next: Friday')
    expect(nextDateOf('care-card-repotting')).toBe('Next: Saturday')
  })

  it('displays plant name', () => {
    mockedUseEffectQuery.mockReturnValue({
      data: mockPlant,
      isLoading: false,
      error: null,
      refetch: jest.fn(),
    })

    render(<PlantDetailScreen />)

    expect(screen.getByText(mockPlant.name)).toBeTruthy()
  })

  it('displays plant image when available', () => {
    const plantWithImage = {
      ...mockPlant,
      imageUrl: 'https://example.com/plant.jpg',
    }

    mockedUseEffectQuery.mockReturnValue({
      data: plantWithImage,
      isLoading: false,
      error: null,
      refetch: jest.fn(),
    })

    render(<PlantDetailScreen />)

    expect(screen.getByTestId('plant-detail-screen')).toBeTruthy()
  })

  it('displays placeholder when no image', () => {
    const plantWithoutImage = {
      ...mockPlant,
      imageUrl: null,
    }

    mockedUseEffectQuery.mockReturnValue({
      data: plantWithoutImage,
      isLoading: false,
      error: null,
      refetch: jest.fn(),
    })

    render(<PlantDetailScreen />)

    expect(screen.getByTestId('plant-hero-placeholder')).toBeTruthy()
  })

  it('displays chat CTA', () => {
    mockedUseEffectQuery.mockReturnValue({
      data: mockPlant,
      isLoading: false,
      error: null,
      refetch: jest.fn(),
    })

    render(<PlantDetailScreen />)

    expect(screen.getByTestId('chat-cta')).toBeTruthy()
    expect(screen.getByText('Get AI-powered care tips and advice')).toBeTruthy()
  })

  it('displays care schedule section', () => {
    mockedUseEffectQuery.mockReturnValue({
      data: mockPlant,
      isLoading: false,
      error: null,
      refetch: jest.fn(),
    })

    render(<PlantDetailScreen />)

    expect(screen.getByText('Care Schedule')).toBeTruthy()
  })

  it('displays ideal environment section', () => {
    mockedUseEffectQuery.mockReturnValue({
      data: mockPlant,
      isLoading: false,
      error: null,
      refetch: jest.fn(),
    })

    render(<PlantDetailScreen />)

    expect(screen.getByText('Ideal Environment')).toBeTruthy()
  })

  it('displays back button', () => {
    mockedUseEffectQuery.mockReturnValue({
      data: mockPlant,
      isLoading: false,
      error: null,
      refetch: jest.fn(),
    })

    render(<PlantDetailScreen />)

    expect(screen.getByTestId('back-button')).toBeTruthy()
  })

  it('displays more options button', () => {
    mockedUseEffectQuery.mockReturnValue({
      data: mockPlant,
      isLoading: false,
      error: null,
      refetch: jest.fn(),
    })

    render(<PlantDetailScreen />)

    expect(screen.getByTestId('more-options-button')).toBeTruthy()
  })

  it('opens options sheet when more button is pressed', () => {
    mockedUseEffectQuery.mockReturnValue({
      data: mockPlant,
      isLoading: false,
      error: null,
      refetch: jest.fn(),
    })

    render(<PlantDetailScreen />)

    fireEvent.press(screen.getByTestId('more-options-button'))

    expect(screen.getByText('Edit Plant Details')).toBeTruthy()
    expect(screen.getByText('Say goodbye')).toBeTruthy()
  })

  it('offers say goodbye instead of delete for a living plant', () => {
    mockedUseEffectQuery.mockReturnValue({
      data: mockPlant,
      isLoading: false,
      error: null,
      refetch: jest.fn(),
    })

    render(<PlantDetailScreen />)

    fireEvent.press(screen.getByTestId('more-options-button'))
    expect(screen.queryByText('Delete permanently')).toBeNull()
    fireEvent.press(screen.getByText('Say goodbye'))

    expect(screen.getByTestId('say-goodbye-title')).toHaveTextContent(
      `Say goodbye to ${mockPlant.name}?`
    )
  })

  it('shows the memorial banner and delete confirmation for a dead plant', () => {
    mockedUseEffectQuery.mockReturnValue({
      data: {
        ...mockPlant,
        diedAt: new Date('2026-02-01'),
        deathCause: 'overwatering',
        deathNote: null,
      },
      isLoading: false,
      error: null,
      refetch: jest.fn(),
    })

    render(<PlantDetailScreen />)

    expect(screen.getByTestId('memorial-banner')).toBeTruthy()
    expect(screen.queryByTestId('care-schedule')).toBeNull()

    fireEvent.press(screen.getByTestId('more-options-button'))
    fireEvent.press(screen.getByText('Delete permanently'))

    expect(screen.getByText(`Delete ${mockPlant.name}?`)).toBeTruthy()
  })

  it('shows the error toast, not success, when the API refuses the delete', async () => {
    mockDeleteResult.current = Result.fail({
      _tag: 'PlantNotAuthorizedError',
      message: 'Forbidden',
    })
    mockedUseEffectQuery.mockReturnValue({
      data: {
        ...mockPlant,
        diedAt: new Date('2026-02-01'),
        deathCause: 'overwatering',
        deathNote: null,
      },
      isLoading: false,
      error: null,
      refetch: jest.fn(),
    })

    render(<PlantDetailScreen />)

    fireEvent.press(screen.getByTestId('more-options-button'))
    fireEvent.press(screen.getByText('Delete permanently'))
    fireEvent.press(screen.getByText('Delete Plant'))

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Failed to delete plant')
    )
    expect(toast.success).not.toHaveBeenCalled()
  })

  describe('Care now', () => {
    const originalFetch = global.fetch

    beforeEach(() => {
      mockedUseEffectMutation.mockImplementation(actualClient.useEffectMutation)
      mockedUseCarePlant.mockImplementation(actualCarePlant.useCarePlant)
      global.fetch = jest.fn(
        async () =>
          new Response(
            JSON.stringify({
              _tag: 'AlreadyCaredTodayError',
              careType: 'watering',
              message: 'This care action was already logged today',
            }),
            { status: 409, headers: { 'content-type': 'application/json' } }
          )
      ) as unknown as typeof fetch
    })

    afterEach(() => {
      global.fetch = originalFetch
    })

    it('shows already logged today, not watered, when the API answers AlreadyCaredTodayError', async () => {
      mockedUseEffectQuery.mockReturnValue({
        data: {
          ...mockPlant,
          schedules: [
            {
              careType: 'watering' as const,
              frequencyDays: 7,
              lastCareAt: new Date(mockIsoStringAgo(8, 'days')),
              nextCareAt: new Date(mockIsoStringAgo(1, 'days')),
            },
          ],
        },
        isLoading: false,
        error: null,
        refetch: jest.fn(),
      })

      render(<PlantDetailScreen />, { wrapper: createQueryWrapper() })

      fireEvent.press(screen.getByTestId('care-card-watering-do-now'))

      await waitFor(() =>
        expect(
          jest.mocked(toast.success).mock.calls.length +
            jest.mocked(toast.error).mock.calls.length
        ).toBe(1)
      )
      expect(toast.success).not.toHaveBeenCalled()
      expect(toast.error).toHaveBeenCalledWith('Already logged today')
    })
  })

  describe('Make personal for the Canopy owner', () => {
    const openCanopyPlantSharedBy = (sharerId: string) => {
      mockCanopy.current = {
        id: 'canopy-1',
        name: 'Home',
        role: 'owner',
        members: [{ userId: 'user-1' }, { userId: 'user-2' }],
      }
      mockedUseEffectQuery.mockReturnValue({
        data: {
          ...mockPlant,
          ownership: 'canopy',
          userId: null,
          canopy: { id: 'canopy-1', name: 'Home' },
          createdBy: { id: sharerId, name: 'Lily' },
        },
        isLoading: false,
        error: null,
        refetch: jest.fn(),
      })
      render(<PlantDetailScreen />)
      fireEvent.press(screen.getByTestId('more-options-button'))
    }

    it("hides it on a plant shared by a member who's still in the Canopy", () => {
      openCanopyPlantSharedBy('user-2')

      expect(screen.queryByTestId('option-unshare')).toBeNull()
      expect(screen.getByTestId('option-mute')).toBeTruthy()
    })

    it('offers it on a plant whose sharer left the Canopy', () => {
      openCanopyPlantSharedBy('user-gone')

      expect(screen.getByTestId('option-unshare')).toBeTruthy()
    })
  })

  it('calls refetch when retry is pressed on error', () => {
    const mockRefetch = jest.fn()
    mockedUseEffectQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error('Failed'),
      refetch: mockRefetch,
    })

    render(<PlantDetailScreen />)

    fireEvent.press(screen.getByText('Try Again'))

    expect(mockRefetch).toHaveBeenCalled()
  })
})
