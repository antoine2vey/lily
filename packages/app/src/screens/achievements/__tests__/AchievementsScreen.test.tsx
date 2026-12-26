import { render, screen } from '@testing-library/react-native'

// Mock dependencies
jest.mock('@/hooks/useAchievements', () => ({
  useAchievements: jest.fn(),
}))

import { useAchievements } from '@/hooks/useAchievements'
import { AchievementsScreen } from '../AchievementsScreen'

const mockedUseAchievements = useAchievements as jest.Mock

const mockAchievements = [
  {
    id: '1',
    key: 'first-plant',
    name: 'First Plant',
    description: 'Add your first plant',
    category: 'plants' as const,
    icon: 'seedling',
    unlocked: true,
    rarity: 'common' as const,
    unlockedAt: '2024-01-15T12:00:00Z',
  },
  {
    id: '2',
    key: 'green-thumb',
    name: 'Green Thumb',
    description: 'Successfully care for 10 plants',
    category: 'care' as const,
    icon: 'heart',
    unlocked: true,
    rarity: 'rare' as const,
    unlockedAt: '2024-02-20T15:30:00Z',
  },
  {
    id: '3',
    key: 'week-warrior',
    name: 'Week Warrior',
    description: 'Maintain a 7-day care streak',
    category: 'streaks' as const,
    icon: 'fire',
    unlocked: false,
    rarity: 'epic' as const,
    progress: 3,
    maxProgress: 7,
  },
]

describe('AchievementsScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('shows loading state initially', () => {
    mockedUseAchievements.mockReturnValue({
      data: undefined,
      isLoading: true,
    })

    render(<AchievementsScreen />)

    // Screen returns null during initial loading (before skeleton delay)
    expect(screen.queryByText('Achievements')).toBeNull()
  })

  it('displays achievement categories', () => {
    mockedUseAchievements.mockReturnValue({
      data: {
        achievements: mockAchievements,
        level: 1,
        unlockedCount: 2,
        totalCount: 10,
      },
      isLoading: false,
    })

    render(<AchievementsScreen />)

    expect(screen.getByText('Plant Collection')).toBeTruthy()
    expect(screen.getByText('Plant Care')).toBeTruthy()
    expect(screen.getByText('Streaks')).toBeTruthy()
  })

  it('keeps the achievements when a refetch fails', () => {
    mockedUseAchievements.mockReturnValue({
      data: {
        achievements: mockAchievements,
        level: 1,
        unlockedCount: 2,
        totalCount: 10,
      },
      isLoading: false,
      error: { _tag: 'UnknownError', message: 'Network request failed' },
    })

    render(<AchievementsScreen />)

    expect(screen.getByText('Plant Collection')).toBeTruthy()
    expect(screen.queryByText('Try Again')).toBeNull()
  })

  it('shows the error state when the first load fails', () => {
    mockedUseAchievements.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: { _tag: 'UnknownError', message: 'Network request failed' },
      refetch: jest.fn(),
    })

    render(<AchievementsScreen />)

    expect(screen.getByText('Try Again')).toBeTruthy()
  })
})
