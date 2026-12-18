import { fireEvent, render } from '@testing-library/react-native'
import { IconButton } from '../IconButton'

describe('IconButton', () => {
  it('does not call onPress when disabled', () => {
    const onPress = jest.fn()
    const { root } = render(
      <IconButton icon="settings" onPress={onPress} disabled />
    )

    fireEvent.press(root)
    expect(onPress).not.toHaveBeenCalled()
  })
})
