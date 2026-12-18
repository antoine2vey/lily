import { mockUsers } from '@/__tests__/fixtures/users'
import { fireEvent, renderWithQuery, screen } from '@/__tests__/utils/render'

jest.mock('@/utils/client', () => ({
  apiEffectRunner: jest.fn(),
}))

// Mock dependencies
jest.mock('@/hooks/useVacation', () => ({
  useVacation: jest.fn(() => ({
    data: { status: 'none', startDate: null, endDate: null },
    isLoading: false,
  })),
}))

jest.mock('@/hooks/useMyCanopy', () => ({
  useMyCanopy: jest.fn(() => ({ data: { canopy: null } })),
}))

jest.mock('@/hooks/useUser', () => ({
  useUser: jest.fn(),
}))

jest.mock('@/hooks/useTheme', () => ({
  useTheme: jest.fn(),
}))

jest.mock('@/contexts/AuthContext', () => ({
  useAuth: jest.fn(() => ({
    logout: jest.fn(),
    state: { _tag: 'Authenticated', user: { name: 'Test' } },
  })),
}))

import { useTheme } from '@/hooks/useTheme'
import { useUser } from '@/hooks/useUser'
import { useVacation } from '@/hooks/useVacation'
import { SettingsScreen } from '../SettingsScreen'

const mockedUseUser = useUser as jest.Mock
const mockedUseTheme = useTheme as jest.Mock
describe('SettingsScreen', () => {
  const mockSetTheme = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
    mockedUseTheme.mockReturnValue({
      theme: 'system' as const,
      setTheme: mockSetTheme,
      isLoading: false,
    })
  })

  it('opens theme modal when theme is pressed', () => {
    mockedUseUser.mockReturnValue({
      data: mockUsers[0],
      isLoading: false,
    })

    renderWithQuery(<SettingsScreen />)

    fireEvent.press(screen.getByText('Theme'))

    expect(screen.getByText('Light')).toBeTruthy()
    expect(screen.getByText('Dark')).toBeTruthy()
  })

  it('shows the picked return day of an active vacation', () => {
    mockedUseUser.mockReturnValue({ data: mockUsers[0], isLoading: false })
    ;(useVacation as jest.Mock).mockReturnValueOnce({
      data: {
        status: 'active',
        startDate: new Date('2024-06-17T00:00:00.000Z'),
        endDate: new Date('2024-06-20T00:00:00.000Z'),
      },
      isLoading: false,
    })

    renderWithQuery(<SettingsScreen />)

    expect(screen.getByText('Until Thu, Jun 20')).toBeTruthy()
  })
})
