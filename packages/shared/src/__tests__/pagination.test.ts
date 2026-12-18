import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  PaginationParams,
  paginate,
  parsePaginationParams,
} from '../domains/common/pagination'

describe('Pagination Utilities', () => {
  describe('PaginationParams Schema', () => {
    it('should use default values when not provided', () => {
      const result = Schema.decodeSync(PaginationParams)({})

      expect(result.page).toBe('1')
      expect(result.limit).toBe('20')
    })
  })

  describe('parsePaginationParams', () => {
    it.each([
      [
        { page: '1', limit: '100000' },
        { page: 1, limit: 200 },
      ],
      [
        { page: '-3', limit: '-5' },
        { page: 1, limit: 1 },
      ],
      [
        { page: '2', limit: '0' },
        { page: 2, limit: 20 },
      ],
    ])('keeps %j within bounds', (params, expected) => {
      expect(parsePaginationParams(params)).toEqual(expected)
    })

    it('honors a tighter per-endpoint maximum', () => {
      expect(parsePaginationParams({ page: '1', limit: '500' }, 50).limit).toBe(
        50
      )
    })

    it('should default to page 1 for invalid page value', () => {
      const result = parsePaginationParams({
        page: 'invalid',
        limit: '20',
      })

      expect(result.page).toBe(1)
      expect(result.limit).toBe(20)
    })

    it('should default to limit 20 for invalid limit value', () => {
      const result = parsePaginationParams({
        page: '1',
        limit: 'invalid',
      })

      expect(result.page).toBe(1)
      expect(result.limit).toBe(20)
    })

    it('should handle decimal strings by truncating', () => {
      const result = parsePaginationParams({
        page: '3.7',
        limit: '25.9',
      })

      // parseInt stops at first non-digit
      expect(result.page).toBe(3)
      expect(result.limit).toBe(25)
    })
  })

  describe('paginate', () => {
    it('should build correct paginated response', () => {
      const items = ['a', 'b', 'c']
      const result = paginate(items, 10, 1, 3)

      expect(result.items).toEqual(['a', 'b', 'c'])
      expect(result.total).toBe(10)
      expect(result.page).toBe(1)
      expect(result.limit).toBe(3)
      expect(result.hasMore).toBe(true)
    })

    it('should handle exactly full last page', () => {
      const items = ['a', 'b', 'c']
      const result = paginate(items, 9, 3, 3)

      // page 3 with limit 3: 3*3=9 >= total 9
      expect(result.hasMore).toBe(false)
    })
  })
})
