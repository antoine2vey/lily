import { fireEvent, render, screen } from '@testing-library/react-native'
import { Chip } from '../Chip'

describe('Chip', () => {
  it('does not call onPress when disabled', () => {
    const onPress = jest.fn()
    render(<Chip label="Disabled" onPress={onPress} disabled />)

    fireEvent.press(screen.getByText('Disabled'))
    expect(onPress).not.toHaveBeenCalled()
  })
})
