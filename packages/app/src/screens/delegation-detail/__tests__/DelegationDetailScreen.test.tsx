import { render, screen } from '@testing-library/react-native'

jest.mock('expo-router', () => ({
  router: { back: jest.fn(), push: jest.fn() },
  useLocalSearchParams: () => ({ delegationId: 'delegation-1' }),
}))

jest.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    state: { _tag: 'Authenticated', user: { id: 'owner-1' } },
  }),
}))

jest.mock('sonner-native', () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}))

const idle = () => ({ mutate: jest.fn(), isPending: false })

jest.mock('@/hooks/useRespondDelegation', () => ({
  useRespondDelegation: idle,
}))
jest.mock('@/hooks/useCancelDelegation', () => ({ useCancelDelegation: idle }))
jest.mock('@/hooks/useCompleteDelegation', () => ({
  useCompleteDelegation: idle,
}))

jest.mock('@/hooks/useDelegation', () => ({
  useDelegation: () => ({
    data: {
      id: 'delegation-1',
      ownerId: 'owner-1',
      ownerName: 'Ada',
      ownerImage: null,
      caretakerId: 'caretaker-1',
      caretakerName: 'Grace',
      caretakerImage: null,
      status: 'accepted',
      message: null,
      startDate: new Date('2024-06-17T00:00:00.000Z'),
      endDate: new Date('2024-06-20T00:00:00.000Z'),
      plants: [],
      respondedAt: null,
      canceledAt: null,
      completedAt: null,
      createdAt: new Date('2024-06-01T09:30:00.000Z'),
      updatedAt: new Date('2024-06-01T09:30:00.000Z'),
    },
    isLoading: false,
  }),
}))

import { DelegationDetailScreen } from '../DelegationDetailScreen'

describe('DelegationDetailScreen', () => {
  it('shows the picked start and end days', () => {
    render(<DelegationDetailScreen />)

    expect(screen.getByText('Mon, Jun 17')).toBeTruthy()
    expect(screen.getByText('Thu, Jun 20')).toBeTruthy()
  })
})
