import en from '../locales/en'
import fr from '../locales/fr'

/**
 * Recursively get all keys from a nested object
 */
function getNestedKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = []

  for (const [key, value] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key

    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      keys.push(...getNestedKeys(value as Record<string, unknown>, fullKey))
    } else {
      keys.push(fullKey)
    }
  }

  return keys
}

describe('Translation files', () => {
  describe('Key parity - common', () => {
    it('FR has all keys from EN', () => {
      const enKeys = getNestedKeys(en.common)
      const frKeys = getNestedKeys(fr.common)

      for (const key of enKeys) {
        expect(frKeys).toContain(key)
      }
    })

    it('EN has all keys from FR', () => {
      const enKeys = getNestedKeys(en.common)
      const frKeys = getNestedKeys(fr.common)

      for (const key of frKeys) {
        expect(enKeys).toContain(key)
      }
    })
  })

  describe('Key parity - auth', () => {
    it('FR has all keys from EN', () => {
      const enKeys = getNestedKeys(en.auth)
      const frKeys = getNestedKeys(fr.auth)

      for (const key of enKeys) {
        expect(frKeys).toContain(key)
      }
    })

    it('EN has all keys from FR', () => {
      const enKeys = getNestedKeys(en.auth)
      const frKeys = getNestedKeys(fr.auth)

      for (const key of frKeys) {
        expect(enKeys).toContain(key)
      }
    })
  })

  describe('Key parity - home', () => {
    it('FR has all keys from EN', () => {
      const enKeys = getNestedKeys(en.home)
      const frKeys = getNestedKeys(fr.home)

      for (const key of enKeys) {
        expect(frKeys).toContain(key)
      }
    })

    it('EN has all keys from FR', () => {
      const enKeys = getNestedKeys(en.home)
      const frKeys = getNestedKeys(fr.home)

      for (const key of frKeys) {
        expect(enKeys).toContain(key)
      }
    })
  })

  describe('Key parity - settings', () => {
    it('FR has all keys from EN', () => {
      const enKeys = getNestedKeys(en.settings)
      const frKeys = getNestedKeys(fr.settings)

      for (const key of enKeys) {
        expect(frKeys).toContain(key)
      }
    })

    it('EN has all keys from FR', () => {
      const enKeys = getNestedKeys(en.settings)
      const frKeys = getNestedKeys(fr.settings)

      for (const key of frKeys) {
        expect(enKeys).toContain(key)
      }
    })
  })

  describe('Key parity - profile', () => {
    it('FR has all keys from EN', () => {
      const enKeys = getNestedKeys(en.profile)
      const frKeys = getNestedKeys(fr.profile)

      for (const key of enKeys) {
        expect(frKeys).toContain(key)
      }
    })

    it('EN has all keys from FR', () => {
      const enKeys = getNestedKeys(en.profile)
      const frKeys = getNestedKeys(fr.profile)

      for (const key of frKeys) {
        expect(enKeys).toContain(key)
      }
    })
  })

  describe('Key parity - plants', () => {
    it('FR has all keys from EN', () => {
      const enKeys = getNestedKeys(en.plants)
      const frKeys = getNestedKeys(fr.plants)

      for (const key of enKeys) {
        expect(frKeys).toContain(key)
      }
    })

    it('EN has all keys from FR', () => {
      const enKeys = getNestedKeys(en.plants)
      const frKeys = getNestedKeys(fr.plants)

      for (const key of frKeys) {
        expect(enKeys).toContain(key)
      }
    })
  })

  describe('Key parity - delegations', () => {
    it('FR has all keys from EN', () => {
      const enKeys = getNestedKeys(en.delegations)
      const frKeys = getNestedKeys(fr.delegations)

      for (const key of enKeys) {
        expect(frKeys).toContain(key)
      }
    })

    it('EN has all keys from FR', () => {
      const enKeys = getNestedKeys(en.delegations)
      const frKeys = getNestedKeys(fr.delegations)

      for (const key of frKeys) {
        expect(enKeys).toContain(key)
      }
    })
  })

  describe('No empty strings', () => {
    it('EN common has no empty strings', () => {
      const keys = getNestedKeys(en.common)
      for (const key of keys) {
        const parts = key.split('.')
        let value: unknown = en.common
        for (const part of parts) {
          value = (value as Record<string, unknown>)[part]
        }
        expect(value).not.toBe('')
      }
    })

    it('FR common has no empty strings', () => {
      const keys = getNestedKeys(fr.common)
      for (const key of keys) {
        const parts = key.split('.')
        let value: unknown = fr.common
        for (const part of parts) {
          value = (value as Record<string, unknown>)[part]
        }
        expect(value).not.toBe('')
      }
    })
  })
})
