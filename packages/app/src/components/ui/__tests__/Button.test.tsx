import { fireEvent, render, screen } from '@testing-library/react-native'
import { Button } from '../Button'

describe('Button', () => {
  it('does not call onPress when disabled', () => {
    const onPress = jest.fn()
    render(
      <Button onPress={onPress} disabled>
        Disabled
      </Button>
    )

    fireEvent.press(screen.getByText('Disabled'))
    expect(onPress).not.toHaveBeenCalled()
  })

  it('does not call onPress when loading', () => {
    const onPress = jest.fn()
    const { root } = render(
      <Button onPress={onPress} loading>
        Loading
      </Button>
    )

    // When loading, the button replaces children with ActivityIndicator
    // Press the root pressable element instead
    fireEvent.press(root)
    expect(onPress).not.toHaveBeenCalled()
  })
})
