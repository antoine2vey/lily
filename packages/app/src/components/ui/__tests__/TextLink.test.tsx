import { fireEvent, render, screen } from '@testing-library/react-native'
import { TextLink } from '../TextLink'

describe('TextLink', () => {
  it('does not call onPress when disabled', () => {
    const onPress = jest.fn()
    render(
      <TextLink onPress={onPress} disabled>
        Disabled
      </TextLink>
    )

    fireEvent.press(screen.getByText('Disabled'))
    expect(onPress).not.toHaveBeenCalled()
  })
})
