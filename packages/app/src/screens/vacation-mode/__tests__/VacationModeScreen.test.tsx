import { fireEvent, render, screen } from '@testing-library/react-native'

jest.mock('expo-router', () => ({
  router: { back: jest.fn(), push: jest.fn() },
}))

jest.mock('sonner-native', () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}))

const mockSetVacation = jest.fn()

jest.mock('@/hooks/useVacation', () => ({
  useVacation: jest.fn(),
  useSetVacation: () => ({ mutate: mockSetVacation, isPending: false }),
  useCancelVacation: () => ({ mutate: jest.fn(), isPending: false }),
}))

import { useVacation } from '@/hooks/useVacation'
import { VacationModeScreen } from '../VacationModeScreen'

const june17 = new Date('2024-06-17T00:00:00.000Z')
const june20 = new Date('2024-06-20T00:00:00.000Z')

const storedVacation = (status: 'scheduled' | 'active') =>
  (useVacation as jest.Mock).mockReturnValue({
    data: { status, startDate: june17, endDate: june20 },
    isLoading: false,
    refetch: jest.fn(),
  })

describe('VacationModeScreen', () => {
  it('shows the picked days of a scheduled vacation', () => {
    storedVacation('scheduled')

    render(<VacationModeScreen />)

    expect(
      screen.getByText(
        'Reminders will pause automatically from Mon, Jun 17 to Thu, Jun 20.'
      )
    ).toBeTruthy()
    expect(screen.getByText('Mon, Jun 17')).toBeTruthy()
    expect(screen.getByText('Thu, Jun 20')).toBeTruthy()
  })

  it('shows the picked days of an active vacation', () => {
    storedVacation('active')

    render(<VacationModeScreen />)

    expect(
      screen.getByText(
        'Care reminders are paused until Thu, Jun 20. When your vacation ends, due dates are moved forward so you can ease back in.'
      )
    ).toBeTruthy()
    expect(
      screen.getByText('Started Mon, Jun 17 — only the return date can change.')
    ).toBeTruthy()
  })

  it('sends the stored days back when the dates are saved untouched', () => {
    storedVacation('scheduled')
    render(<VacationModeScreen />)

    fireEvent.press(screen.getByText('Update dates'))

    expect(mockSetVacation).toHaveBeenCalledWith(
      { startDate: june17, endDate: june20 },
      expect.anything()
    )
  })
})
