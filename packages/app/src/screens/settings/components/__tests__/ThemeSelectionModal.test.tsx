import { fireEvent, render, screen } from '@testing-library/react-native'
import { ThemeSelectionModal } from '../ThemeSelectionModal'

describe('ThemeSelectionModal', () => {
  const mockOnClose = jest.fn()
  const mockOnSelect = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('calls onSelect when theme option is pressed', () => {
    render(
      <ThemeSelectionModal
        visible={true}
        onClose={mockOnClose}
        currentTheme="light"
        onSelect={mockOnSelect}
      />
    )

    fireEvent.press(screen.getByText('Dark'))

    expect(mockOnSelect).toHaveBeenCalledWith('dark')
  })
})
