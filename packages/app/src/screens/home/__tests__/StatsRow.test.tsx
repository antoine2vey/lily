import { render, screen } from '@testing-library/react-native'
import { StatsRow } from '../components/StatsRow'

describe('StatsRow', () => {
  it('shows warning icon when attention count is greater than 0', () => {
    render(<StatsRow total={5} healthy={4} attention={1} />)

    expect(screen.getByTestId('attention-warning-icon')).toBeTruthy()
  })

  it('does not show warning icon when attention count is 0', () => {
    render(<StatsRow total={5} healthy={5} attention={0} />)

    expect(screen.queryByTestId('attention-warning-icon')).toBeNull()
  })
})
