import { render, screen } from '@testing-library/react-native'
import { ProgressBar } from '../ProgressBar'

describe('ProgressBar', () => {
  it('renders with percentage', () => {
    render(<ProgressBar progress={0.75} showPercentage />)
    expect(screen.getByText('75%')).toBeTruthy()
  })

  it('clamps progress to 0 when negative', () => {
    render(<ProgressBar progress={-0.5} showPercentage />)
    expect(screen.getByText('0%')).toBeTruthy()
  })

  it('clamps progress to 100 when over 1', () => {
    render(<ProgressBar progress={1.5} showPercentage />)
    expect(screen.getByText('100%')).toBeTruthy()
  })

  it('rounds percentage to whole number', () => {
    render(<ProgressBar progress={0.333} showPercentage />)
    expect(screen.getByText('33%')).toBeTruthy()
  })
})
