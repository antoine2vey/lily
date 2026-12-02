import { render, screen } from '@testing-library/react-native'
import { scheduleOfMovedOwner } from '@/__tests__/fixtures/moved-owner'
import { DelegationPlantList } from '../DelegationPlantList'

describe('DelegationPlantList', () => {
  it("shows a plant's stored due day after its owner changed timezone", () => {
    render(
      <DelegationPlantList
        plants={[
          {
            id: 'plant-1',
            name: 'Monstera',
            imageUrl: null,
            health: 'HEALTHY',
            schedules: [scheduleOfMovedOwner('watering', '2024-01-17', 2)],
          },
        ]}
      />
    )

    expect(screen.getByText('Wed, Jan 17')).toBeTruthy()
  })

  it('shows no schedule for a plant without a watering schedule', () => {
    render(
      <DelegationPlantList
        plants={[
          {
            id: 'plant-1',
            name: 'Monstera',
            imageUrl: null,
            health: 'HEALTHY',
            schedules: [],
          },
        ]}
      />
    )

    expect(screen.getByText('No schedule')).toBeTruthy()
  })
})
