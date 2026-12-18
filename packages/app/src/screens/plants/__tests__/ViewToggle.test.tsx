import { render, screen } from '@testing-library/react-native'
import { ViewToggle } from '../components/ViewToggle'

describe('ViewToggle', () => {
  const mockOnToggle = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('has accessibility label for grid view', () => {
    render(<ViewToggle view="grid" onToggle={mockOnToggle} />)

    expect(screen.getByLabelText('Switch to list view')).toBeTruthy()
  })

  it('has accessibility label for list view', () => {
    render(<ViewToggle view="list" onToggle={mockOnToggle} />)

    expect(screen.getByLabelText('Switch to grid view')).toBeTruthy()
  })
})
