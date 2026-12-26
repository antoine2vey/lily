import { fireEvent, render, screen } from '@testing-library/react-native'
import { HydrationCard } from '../components/HydrationCard'

describe('HydrationCard', () => {
  const mockPlants = [
    { id: '1', name: 'Monstera', imageUrl: 'https://example.com/monstera.jpg' },
    { id: '2', name: 'Fern', imageUrl: undefined },
    { id: '3', name: 'Cactus', imageUrl: 'https://example.com/cactus.jpg' },
  ]

  const mockOnWaterAll = jest.fn()
  const mockOnPlantPress = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('renders nothing when no plants need water', () => {
    const { toJSON } = render(
      <HydrationCard
        plants={[]}
        onWaterAll={mockOnWaterAll}
        onPlantPress={mockOnPlantPress}
      />
    )

    expect(toJSON()).toBeNull()
  })

  it('calls onPlantPress when plant is pressed', () => {
    render(
      <HydrationCard
        plants={mockPlants}
        onWaterAll={mockOnWaterAll}
        onPlantPress={mockOnPlantPress}
      />
    )

    fireEvent.press(screen.getByLabelText('View Monstera'))

    expect(mockOnPlantPress).toHaveBeenCalledWith('1')
  })

  it('mounts only the first circles when many plants need water', () => {
    const plants = Array.from({ length: 300 }, (_, i) => ({
      id: `p${i}`,
      name: `Plant ${i}`,
      imageUrl: undefined,
    }))

    render(
      <HydrationCard
        plants={plants}
        onWaterAll={mockOnWaterAll}
        onPlantPress={mockOnPlantPress}
      />
    )

    expect(screen.getByLabelText('View Plant 0')).toBeTruthy()
    expect(screen.queryByLabelText('View Plant 299')).toBeNull()
    expect(screen.queryAllByLabelText(/^View Plant \d+$/).length).toBeLessThan(
      30
    )
  })
})
