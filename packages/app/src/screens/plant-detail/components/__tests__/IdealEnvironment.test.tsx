import { render, screen } from '@testing-library/react-native'
import { IdealEnvironment } from '../IdealEnvironment'

describe('IdealEnvironment', () => {
  it('displays sunlight level', () => {
    render(
      <IdealEnvironment
        sunlightPercentage={50}
        waterPercentage={50}
        humidityPercentage={50}
      />
    )

    expect(screen.getByText('Sunlight')).toBeTruthy()
    expect(screen.getByText('Bright indirect')).toBeTruthy()
  })

  it('displays water level', () => {
    render(
      <IdealEnvironment
        sunlightPercentage={50}
        waterPercentage={80}
        humidityPercentage={50}
      />
    )

    expect(screen.getByText('Water')).toBeTruthy()
    expect(screen.getByText('High')).toBeTruthy()
  })

  it('displays humidity level', () => {
    render(
      <IdealEnvironment
        sunlightPercentage={50}
        waterPercentage={50}
        humidityPercentage={90}
      />
    )

    expect(screen.getByText('Humidity')).toBeTruthy()
    expect(screen.getByText('Tropical')).toBeTruthy()
  })
})
