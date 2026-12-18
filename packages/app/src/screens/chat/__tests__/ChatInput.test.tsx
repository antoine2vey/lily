import { fireEvent, render, screen } from '@testing-library/react-native'
import { ChatInput } from '../components/ChatInput'

describe('ChatInput', () => {
  const mockOnSend = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('asks about the plant in a plant chat', () => {
    render(<ChatInput onSend={mockOnSend} isPlantChat />)

    expect(screen.getByPlaceholderText('Ask about this plant...')).toBeTruthy()
  })

  it('asks about all plants in a general chat', () => {
    render(<ChatInput onSend={mockOnSend} isPlantChat={false} />)

    expect(
      screen.getByPlaceholderText('Ask Lily about your plants...')
    ).toBeTruthy()
    expect(screen.queryByPlaceholderText('Ask about this plant...')).toBeNull()
  })

  it('sends the trimmed text and clears the input', () => {
    render(<ChatInput onSend={mockOnSend} isPlantChat />)

    fireEvent.changeText(
      screen.getByPlaceholderText('Ask about this plant...'),
      '  Hello  '
    )
    fireEvent.press(screen.getByTestId('chat-send-button'))

    expect(mockOnSend).toHaveBeenCalledWith('Hello', undefined)
    expect(screen.queryByDisplayValue('Hello')).toBeNull()
  })

  it('does not send blank text', () => {
    render(<ChatInput onSend={mockOnSend} isPlantChat />)

    fireEvent.changeText(
      screen.getByPlaceholderText('Ask about this plant...'),
      '   '
    )
    fireEvent.press(screen.getByTestId('chat-send-button'))

    expect(mockOnSend).not.toHaveBeenCalled()
  })
})
