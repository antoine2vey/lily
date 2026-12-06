import { containsPattern } from '@lily/api/repositories/plant-catalog.repository'
import { describe, expect, it } from 'vitest'

describe('containsPattern', () => {
  it.each([
    ['monstera', '%monstera%'],
    ['%', '%\\%%'],
    ['_', '%\\_%'],
    ['\\', '%\\\\%'],
    ['a%b_c\\d', '%a\\%b\\_c\\\\d%'],
  ])('matches %j as itself inside any name', (query, pattern) => {
    expect(containsPattern(query)).toBe(pattern)
  })
})
