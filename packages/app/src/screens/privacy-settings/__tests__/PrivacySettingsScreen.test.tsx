import { fireEvent, render, screen } from '@testing-library/react-native'

// Mock dependencies
jest.mock('@/hooks/usePrivacySettings', () => ({
  usePrivacySettings: jest.fn(),
  useUpdatePrivacySettings: jest.fn(),
}))

jest.mock('@/hooks/useWeatherSettings', () => ({
  useWeatherSettings: jest.fn(() => ({ data: undefined })),
  useToggleWeather: jest.fn(() => ({ mutate: jest.fn() })),
}))

import {
  usePrivacySettings,
  useUpdatePrivacySettings,
} from '@/hooks/usePrivacySettings'
import { PrivacySettingsScreen } from '../PrivacySettingsScreen'

const mockedUsePrivacySettings = usePrivacySettings as jest.Mock
const mockedUseUpdatePrivacySettings = useUpdatePrivacySettings as jest.Mock
describe('PrivacySettingsScreen', () => {
  const mockUpdateSettings = jest.fn()

  const defaultSettings = {
    publicProfile: true,
    shareGrowthData: false,
    personalizedTips: true,
  }

  beforeEach(() => {
    jest.clearAllMocks()
    mockedUseUpdatePrivacySettings.mockReturnValue({
      mutate: mockUpdateSettings,
    })
  })

  it('calls updateSettings when toggle is changed', () => {
    mockedUsePrivacySettings.mockReturnValue({
      data: defaultSettings,
      isLoading: false,
    })

    render(<PrivacySettingsScreen />)

    const publicProfileToggle = screen.getByTestId('toggle-public-profile')
    fireEvent(publicProfileToggle, 'valueChange', false)

    expect(mockUpdateSettings).toHaveBeenCalledWith({ publicProfile: false })
  })
})
