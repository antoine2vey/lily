import { fireEvent, render, screen } from '@testing-library/react-native'
import { LanguageSelectionModal } from '../LanguageSelectionModal'

const mockSetLanguage = jest.fn().mockResolvedValue(undefined)
let mockLanguage = 'en'

jest.mock('@/hooks/useLocalization', () => ({
  useLocalization: () => ({
    t: (key: string) => key,
    language: mockLanguage,
    setLanguage: mockSetLanguage,
    isLoading: false,
    supportedLanguages: [
      { code: 'en', name: 'English', nativeName: 'English' },
      { code: 'fr', name: 'French', nativeName: 'Français' },
    ],
  }),
}))

describe('LanguageSelectionModal', () => {
  const mockOnClose = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
    mockLanguage = 'en'
  })

  it('calls setLanguage when a language is selected', () => {
    render(<LanguageSelectionModal visible={true} onClose={mockOnClose} />)

    fireEvent.press(screen.getByText('Français'))

    expect(mockSetLanguage).toHaveBeenCalledWith('fr')
  })

  it('selecting the same language still calls setLanguage and closes', async () => {
    mockLanguage = 'en'
    render(<LanguageSelectionModal visible={true} onClose={mockOnClose} />)

    fireEvent.press(screen.getByText('English'))

    expect(mockSetLanguage).toHaveBeenCalledWith('en')

    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(mockOnClose).toHaveBeenCalled()
  })
})
