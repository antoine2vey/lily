import { render, screen } from '@testing-library/react-native'

// Mock dependencies
jest.mock('@/hooks/useSubscriptionUsage', () => ({
  useSubscriptionUsage: jest.fn(),
}))

jest.mock('@/contexts/RevenueCatContext', () => ({
  useRevenueCat: jest.fn().mockReturnValue({
    offerings: null,
    isLoading: false,
    purchase: jest.fn(),
    restore: jest.fn(),
  }),
}))

jest.mock('@/services/revenuecat', () => ({
  isDevModeEnabled: jest.fn().mockReturnValue(false),
}))

import { useSubscriptionUsage } from '@/hooks/useSubscriptionUsage'
import { SubscriptionUsageScreen } from '../SubscriptionUsageScreen'

const mockedUseSubscriptionUsage = useSubscriptionUsage as jest.Mock

const createMockUsageData = (overrides = {}) => ({
  planName: 'Free',
  status: 'active' as const,
  isPremium: false,
  usage: [
    { type: 'ai_chats' as const, current: 5, max: 10 },
    { type: 'plant_ids' as const, current: 3, max: 5 },
    { type: 'card_scans' as const, current: 2, max: 5 },
  ],
  ...overrides,
})

describe('SubscriptionUsageScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('displays upgrade section for free users', () => {
    mockedUseSubscriptionUsage.mockReturnValue({
      data: createMockUsageData({ isPremium: false }),
      isLoading: false,
    })

    render(<SubscriptionUsageScreen />)

    expect(screen.getByText('Upgrade to Lily Pro')).toBeTruthy()
  })

  it('hides upgrade section for premium users', () => {
    mockedUseSubscriptionUsage.mockReturnValue({
      data: createMockUsageData({ isPremium: true, planName: 'Premium' }),
      isLoading: false,
    })

    render(<SubscriptionUsageScreen />)

    expect(screen.queryByText('Upgrade to Lily Pro')).toBeNull()
  })
})
