import { render, screen } from '@testing-library/react-native'
import type { UIMessage } from 'ai'
import { ChatMessage } from '../components/ChatMessage'

describe('ChatMessage', () => {
  it('renders assistant message content', () => {
    const message: UIMessage = {
      id: 'msg-2',
      role: 'assistant',
      parts: [
        {
          type: 'text',
          text: 'Water your monstera when the top inch of soil is dry.',
        },
      ],
    }

    render(<ChatMessage message={message} />)

    expect(
      screen.getByText('Water your monstera when the top inch of soil is dry.')
    ).toBeTruthy()
  })
})
