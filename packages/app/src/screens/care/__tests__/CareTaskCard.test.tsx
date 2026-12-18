import { fireEvent, render, screen } from '@testing-library/react-native'
import { mockNow } from '@/__tests__/utils/dates'
import { CareTaskCard } from '../components/CareTaskCard'

describe('CareTaskCard', () => {
  const mockOnCardPress = jest.fn()
  const mockOnPlantPhotoPress = jest.fn()
  const mockOnUndo = jest.fn()

  const baseTask = {
    id: 'task-1',
    plantId: 'plant-1',
    plantName: 'Monstera Deliciosa',
    plantImageUrl: 'https://example.com/monstera.jpg',
    type: 'watering' as const,
    completed: false,
    dueDate: mockNow(),
  }

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('displays watering badge for watering task', () => {
    render(
      <CareTaskCard
        task={baseTask}
        onCardPress={mockOnCardPress}
        onPlantPhotoPress={mockOnPlantPhotoPress}
      />
    )

    expect(screen.getByText('WATERING')).toBeTruthy()
  })

  it('displays fertilization badge for fertilization task', () => {
    const fertilizeTask = {
      ...baseTask,
      type: 'fertilization' as const,
    }

    render(
      <CareTaskCard
        task={fertilizeTask}
        onCardPress={mockOnCardPress}
        onPlantPhotoPress={mockOnPlantPhotoPress}
      />
    )

    expect(screen.getByText('FERTILIZATION')).toBeTruthy()
  })

  it('shows undo button when isPendingCompletion is true', () => {
    render(
      <CareTaskCard
        task={baseTask}
        onCardPress={mockOnCardPress}
        onPlantPhotoPress={mockOnPlantPhotoPress}
        onUndo={mockOnUndo}
        isPendingCompletion={true}
      />
    )

    expect(screen.getByText('Undo ?')).toBeTruthy()
  })

  it('disables card press when isPendingCompletion is true', () => {
    render(
      <CareTaskCard
        task={baseTask}
        onCardPress={mockOnCardPress}
        onPlantPhotoPress={mockOnPlantPhotoPress}
        onUndo={mockOnUndo}
        isPendingCompletion={true}
      />
    )

    fireEvent.press(screen.getByText('Monstera Deliciosa'))

    expect(mockOnCardPress).not.toHaveBeenCalled()
  })
})
