import { render, screen } from '@testing-library/react-native'

jest.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    state: { _tag: 'Authenticated', user: { id: 'owner-1' } },
  }),
}))

import { DelegationCard } from '../components/DelegationCard'

describe('DelegationCard', () => {
  it('shows the picked start and end days', () => {
    render(
      <DelegationCard
        delegation={{
          id: 'delegation-1',
          ownerId: 'owner-1',
          ownerName: 'Ada',
          ownerImage: null,
          caretakerId: 'caretaker-1',
          caretakerName: 'Grace',
          caretakerImage: null,
          status: 'accepted',
          startDate: new Date('2024-06-17T00:00:00.000Z'),
          endDate: new Date('2024-06-20T00:00:00.000Z'),
          plantCount: 2,
          createdAt: new Date('2024-06-01T09:30:00.000Z'),
        }}
        onPress={jest.fn()}
      />
    )

    expect(screen.getByText(/Mon, Jun 17/)).toBeTruthy()
    expect(screen.getByText(/Thu, Jun 20/)).toBeTruthy()
  })
})
