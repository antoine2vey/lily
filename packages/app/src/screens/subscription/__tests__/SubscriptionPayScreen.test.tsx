import { fireEvent, render, screen } from '@testing-library/react-native'

// Mock dependencies
jest.mock('@/contexts/RevenueCatContext', () => ({
  useRevenueCat: jest.fn().mockReturnValue({
    offerings: {
      current: {
        monthly: {
          identifier: '$rc_monthly',
          product: {
            priceString: '$4.99',
            price: 4.99,
          },
        },
        annual: {
          identifier: '$rc_annual',
          product: {
            priceString: '$39.99',
            price: 39.99,
          },
        },
      },
    },
    isLoading: false,
    purchase: jest.fn(),
    restore: jest.fn(),
  }),
}))

jest.mock('@/services/revenuecat', () => ({
  isDevModeEnabled: jest.fn().mockReturnValue(false),
}))

import { SubscriptionPayScreen } from '../SubscriptionPayScreen'

describe('SubscriptionPayScreen', () => {
  it('shows annual price by default', () => {
    render(<SubscriptionPayScreen />)

    expect(
      screen.getByText('Subscribe for $39.99/yr (billed annually)')
    ).toBeTruthy()
  })

  it('shows monthly price when toggled', () => {
    render(<SubscriptionPayScreen />)

    fireEvent.press(screen.getByText('Monthly'))

    expect(screen.getByText('Subscribe for $4.99/mo')).toBeTruthy()
  })
})
