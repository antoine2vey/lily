import { fireEvent, render, screen } from '@testing-library/react-native'
import { PlantFilters } from '../components/PlantFilters'

describe('PlantFilters', () => {
  const mockOnFilterChange = jest.fn()
  const defaultCounts = {
    all: 10,
    watering: 4,
    fertilizing: 2,
    needsAttention: 1,
  }

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('renders all filter options', () => {
    render(
      <PlantFilters
        selectedFilter="all"
        onFilterChange={mockOnFilterChange}
        counts={defaultCounts}
      />
    )

    expect(screen.getByText('All (10)')).toBeTruthy()
    expect(screen.getByText('Needs Watering (4)')).toBeTruthy()
    expect(screen.getByText('Needs Fertilizing (2)')).toBeTruthy()
  })

  it('calls onFilterChange when watering filter is pressed', () => {
    render(
      <PlantFilters
        selectedFilter="all"
        onFilterChange={mockOnFilterChange}
        counts={defaultCounts}
      />
    )

    fireEvent.press(screen.getByText('Needs Watering (4)'))

    expect(mockOnFilterChange).toHaveBeenCalledWith('watering')
  })

  it('calls onFilterChange with fertilizing when fertilizing filter pressed', () => {
    render(
      <PlantFilters
        selectedFilter="all"
        onFilterChange={mockOnFilterChange}
        counts={defaultCounts}
      />
    )

    fireEvent.press(screen.getByText('Needs Fertilizing (2)'))

    expect(mockOnFilterChange).toHaveBeenCalledWith('fertilizing')
  })
})
