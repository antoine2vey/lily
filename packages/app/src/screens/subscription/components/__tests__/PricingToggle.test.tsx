import { fireEvent, render, screen } from '@testing-library/react-native'
import { PricingToggle } from '../PricingToggle'

describe('PricingToggle', () => {
  const mockOnSelect = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('calls onSelect with monthly when monthly is pressed', () => {
    render(
      <PricingToggle
        selected="annual"
        onSelect={mockOnSelect}
        monthlyPrice="$9.99"
        annualPrice="$79.99"
      />
    )

    fireEvent.press(screen.getByText('Monthly'))

    expect(mockOnSelect).toHaveBeenCalledWith('monthly')
  })

  it('calls onSelect with annual when annual is pressed', () => {
    render(
      <PricingToggle
        selected="monthly"
        onSelect={mockOnSelect}
        monthlyPrice="$9.99"
        annualPrice="$79.99"
      />
    )

    fireEvent.press(screen.getByText('Annual'))

    expect(mockOnSelect).toHaveBeenCalledWith('annual')
  })
})
