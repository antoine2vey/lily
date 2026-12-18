import { render, screen } from '@testing-library/react-native'
import { Text } from 'react-native'
import { PlanCard } from '../PlanCard'

describe('PlanCard', () => {
  it('shows active badge', () => {
    render(
      <PlanCard planName="Pro" status="active">
        <Text>Content</Text>
      </PlanCard>
    )

    expect(screen.getByText('Active')).toBeTruthy()
  })

  it('shows trial badge', () => {
    render(
      <PlanCard planName="Pro" status="trialing">
        <Text>Content</Text>
      </PlanCard>
    )

    expect(screen.getByText('Trial')).toBeTruthy()
  })

  it('shows canceled badge', () => {
    render(
      <PlanCard planName="Pro" status="canceled">
        <Text>Content</Text>
      </PlanCard>
    )

    expect(screen.getByText('Canceled')).toBeTruthy()
  })

  it('shows past due badge', () => {
    render(
      <PlanCard planName="Pro" status="past_due">
        <Text>Content</Text>
      </PlanCard>
    )

    expect(screen.getByText('Past Due')).toBeTruthy()
  })
})
