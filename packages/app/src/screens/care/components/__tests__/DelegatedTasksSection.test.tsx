import { CareDay } from '@lily/shared'
import type { PlantCareSchedule } from '@lily/shared/plant'
import { render, screen } from '@testing-library/react-native'
import { scheduleOfMovedOwner } from '@/__tests__/fixtures/moved-owner'
import { useDelegatedTasks } from '@/hooks/useDelegatedTasks'
import { DelegatedTasksSection } from '../DelegatedTasksSection'

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }))
jest.mock('@/hooks/useDelegatedTasks', () => ({ useDelegatedTasks: jest.fn() }))

const mockedUseDelegatedTasks = useDelegatedTasks as jest.Mock

const task = (plantName: string, schedule: PlantCareSchedule) => ({
  delegationId: 'delegation-1',
  plantId: plantName,
  plantName,
  plantImage: null,
  ownerName: 'Alex',
  schedules: [schedule],
  health: 'HEALTHY',
})

describe('DelegatedTasksSection', () => {
  it('shows due days that agree with the order the API sorted them in', () => {
    mockedUseDelegatedTasks.mockReturnValue({
      data: [
        task('Fern', {
          careType: 'watering',
          frequencyDays: 7,
          lastCareAt: null,
          nextCareAt: new Date('2024-01-17T10:00:00.000Z'),
          dueDay: CareDay.make('2024-01-17'),
          status: { _tag: 'Upcoming', inDays: 2 },
        }),
        task('Monstera', scheduleOfMovedOwner('watering', '2024-01-18', 3)),
      ],
    })

    render(<DelegatedTasksSection />)

    expect(
      screen.getAllByText(/, Jan /).map((date) => date.props.children)
    ).toEqual(['Wed, Jan 17', 'Thu, Jan 18'])
  })
})
