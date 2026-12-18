import { LANGUAGE_STORAGE_KEY } from '../types'

describe('i18n types', () => {
  describe('LANGUAGE_STORAGE_KEY', () => {
    it('has expected value', () => {
      expect(LANGUAGE_STORAGE_KEY).toBe('lily_language_preference')
    })
  })
})
