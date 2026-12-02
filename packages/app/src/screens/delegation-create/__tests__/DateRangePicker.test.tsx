import { render, screen } from '@testing-library/react-native'
import { DateRangePicker } from '../components/DateRangePicker'

describe('DateRangePicker', () => {
  it('shows the picked start and end days', () => {
    render(
      <DateRangePicker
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
