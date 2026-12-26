import { CARE_TASK_UNDO_TIMEOUT_MS } from '@lily/shared'
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { carePlanIds, mockCarePlan } from '@/__tests__/fixtures/care-plans'

jest.mock('sonner-native', () => ({
  toast: { success: jest.fn(), error: jest.fn(), dismiss: jest.fn() },
}))

jest.mock('@/hooks/useVacation', () => ({
  useVacation: jest.fn(() => ({ data: { status: 'none' }, isLoading: false })),
}))

jest.mock('@/hooks/useCareTasks', () => ({ useCareTasks: jest.fn() }))

jest.mock('@/hooks/useCompleteTask', () => ({
  useCompleteTask: jest.fn(() => ({ mutate: jest.fn() })),
}))

jest.mock('@/hooks/useDelegatedTasks', () => ({
  useDelegatedTasks: jest.fn(() => ({ data: undefined })),
}))

jest.mock('@/hooks/useCarePlans', () => ({ useCarePlans: jest.fn() }))

const mockCompleteStep = jest.fn()
jest.mock('@/hooks/useCarePlanMutations', () => ({
  useCompleteCarePlanStep: () => ({ mutate: mockCompleteStep }),
  useUncompleteCarePlanStep: () => ({ mutate: jest.fn() }),
  useDeleteCarePlan: () => ({ mutate: jest.fn() }),
  useDeleteCarePlanStep: () => ({ mutate: jest.fn() }),
}))

jest.mock('@/hooks/useSkipWaitingPreference', () => ({
  useSkipWaitingPreference: () => ({
    skipWaiting: false,
    setSkipWaiting: jest.fn(),
    isLoading: false,
  }),
}))

import { useCarePlans } from '@/hooks/useCarePlans'
import { useCareTasks } from '@/hooks/useCareTasks'
import { CareScreen } from '../CareScreen'

const todayTasks = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: `task-${i}`,
    plantId: `plant-${i}`,
    plantName: `Plant ${i}`,
    plantImageUrl: null,
    type: 'watering' as const,
    completed: false,
    dueDate: new Date('2026-06-10T08:00:00Z'),
    dueDayOffset: 0,
    localDueDate: '2026-06-10',
  }))

const withTasks = (count: number) => ({
  data: { overdue: [], today: todayTasks(count), upcoming: [] },
  isLoading: false,
})

describe('CareScreen care plans', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    mockCompleteStep.mockClear()
    ;(useCarePlans as jest.Mock).mockReturnValue({
      data: { items: [mockCarePlan] },
    })
  })

  afterEach(() => jest.useRealTimers())

  it('completes a step whose countdown ends after the plans row left the list window', () => {
    ;(useCareTasks as jest.Mock).mockReturnValue(withTasks(0))
    const { rerender } = render(<CareScreen />)

    fireEvent.press(
      screen.getByTestId(`care-plan-step-${carePlanIds.openStep}`)
    )

    // A refetch brings in enough tasks to push the plans row past the
    // rendered window, so the list unmounts it during the countdown.
    ;(useCareTasks as jest.Mock).mockReturnValue(withTasks(60))
    rerender(<CareScreen />)
    expect(screen.queryByTestId('care-plans-section')).toBeNull()

    act(() => {
      jest.advanceTimersByTime(CARE_TASK_UNDO_TIMEOUT_MS)
    })

    expect(mockCompleteStep).toHaveBeenCalledWith(
      { params: { planId: carePlanIds.plan, stepId: carePlanIds.openStep } },
      expect.anything()
    )
  })
})
