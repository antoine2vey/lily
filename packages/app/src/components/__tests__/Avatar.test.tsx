import { render, screen } from '@testing-library/react-native'
import { Avatar } from '../Avatar'

describe('Avatar', () => {
  it('renders initials when no source', () => {
    render(<Avatar name="John Doe" />)
    expect(screen.getByText('JD')).toBeTruthy()
  })

  it('renders first letter of name as fallback', () => {
    render(<Avatar name="Alice" />)
    expect(screen.getByText('A')).toBeTruthy()
  })

  it('renders question mark when no name provided', () => {
    render(<Avatar />)
    expect(screen.getByText('?')).toBeTruthy()
  })

  it('handles three-word names correctly', () => {
    render(<Avatar name="John Paul Smith" />)
    expect(screen.getByText('JP')).toBeTruthy()
  })
})
