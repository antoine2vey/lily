import { render, screen } from '@testing-library/react-native'
import { PlantSearchBar } from '../components/PlantSearchBar'

describe('PlantSearchBar', () => {
  const mockOnChangeText = jest.fn()
  const mockOnClear = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('does not show clear button when value is empty', () => {
    render(
      <PlantSearchBar
        value=""
        onChangeText={mockOnChangeText}
        onClear={mockOnClear}
      />
    )

    expect(screen.queryByTestId('clear-button')).toBeNull()
  })

  it('shows clear button when value is not empty', () => {
    render(
      <PlantSearchBar
        value="monstera"
        onChangeText={mockOnChangeText}
        onClear={mockOnClear}
      />
    )

    expect(screen.getByTestId('clear-button')).toBeTruthy()
  })
})
