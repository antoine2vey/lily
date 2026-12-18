import { describe, expect, it } from 'vitest'
import { compact } from '../domains/common/record'

describe('Record Utilities', () => {
  describe('compact', () => {
    it('should remove undefined values from an object', () => {
      const obj = {
        name: 'Plant',
        description: undefined,
        age: 5,
      }

      const result = compact(obj)

      expect(result).toEqual({
        name: 'Plant',
        age: 5,
      })
      expect('description' in result).toBe(false)
    })

    it('should keep null values', () => {
      const obj = {
        name: 'Plant',
        description: null,
        notes: undefined,
      }

      const result = compact(obj)

      expect(result).toEqual({
        name: 'Plant',
        description: null,
      })
      expect('notes' in result).toBe(false)
    })

    it('should keep false values', () => {
      const obj = {
        active: false,
        deleted: undefined,
      }

      const result = compact(obj)

      expect(result).toEqual({
        active: false,
      })
    })

    it('should allow defaults to override compacted values', () => {
      const obj = {
        name: 'Original',
        value: 10,
        removed: undefined,
      }
      const defaults = {
        name: 'Overridden',
        extra: 'new',
      }

      const result = compact(obj, defaults)

      expect(result).toEqual({
        name: 'Overridden',
        value: 10,
        extra: 'new',
      })
    })
  })
})
