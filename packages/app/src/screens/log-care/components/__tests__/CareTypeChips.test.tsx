import { fireEvent, render, screen } from '@testing-library/react-native'
import { CareTypeChips } from '../CareTypeChips'

describe('CareTypeChips', () => {
  const mockOnValueChange = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('calls onValueChange when fertilization is pressed', () => {
    render(<CareTypeChips value="watering" onValueChange={mockOnValueChange} />)

    fireEvent.press(screen.getByText('Fertilization'))

    expect(mockOnValueChange).toHaveBeenCalledWith('fertilization')
  })

  it('calls onValueChange with watering when watering is pressed', () => {
    render(
      <CareTypeChips value="fertilization" onValueChange={mockOnValueChange} />
    )

    fireEvent.press(screen.getByText('Watering'))

    expect(mockOnValueChange).toHaveBeenCalledWith('watering')
  })
})
