import { render, screen } from '@testing-library/react-native'
import { VacationDatePicker } from '../components/VacationDatePicker'

describe('VacationDatePicker', () => {
  it('shows the picked leaving and return days', () => {
    render(
      <VacationDatePicker
        startDate="2024-06-17"
        endDate="2024-06-20"
        onStartDateChange={jest.fn()}
        onEndDateChange={jest.fn()}
      />
    )

    expect(screen.getByText('Mon, Jun 17')).toBeTruthy()
    expect(screen.getByText('Thu, Jun 20')).toBeTruthy()
  })
})
