import { fireEvent, render, screen } from '@testing-library/react-native'
import { ConfirmationModal } from '../ConfirmationModal'

describe('ConfirmationModal', () => {
  const defaultProps = {
    visible: true,
    title: 'Confirm Action',
    message: 'Are you sure you want to proceed?',
    onConfirm: jest.fn(),
    onCancel: jest.fn(),
  }

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('calls onConfirm when confirm pressed', () => {
    const onConfirm = jest.fn()
    render(<ConfirmationModal {...defaultProps} onConfirm={onConfirm} />)

    fireEvent.press(screen.getByText('Confirm'))
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('calls onCancel when cancel pressed', () => {
    const onCancel = jest.fn()
    render(<ConfirmationModal {...defaultProps} onCancel={onCancel} />)

    fireEvent.press(screen.getByText('Cancel'))
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('does not render content when not visible', () => {
    const { queryByText } = render(
      <ConfirmationModal {...defaultProps} visible={false} />
    )
    // Content should not be rendered when modal is not visible
    expect(queryByText('Confirm Action')).toBeNull()
  })
})
