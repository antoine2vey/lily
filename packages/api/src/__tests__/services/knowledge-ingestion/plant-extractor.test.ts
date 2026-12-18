import {
  extractPlantMentions,
  extractPrimaryPlantType,
} from '@lily/api/services/knowledge-ingestion/processing/plant-extractor'
import { describe, expect, it } from 'vitest'

describe('extractPlantMentions', () => {
  it('should return empty array when no plants are mentioned', () => {
    const content =
      'This is a general article about gardening tools and techniques.'
    expect(extractPlantMentions(content)).toEqual([])
  })

  it('should extract multiple plant mentions', () => {
    const content =
      'I have a pothos, a snake plant, and a peace lily in my living room.'
    const mentions = extractPlantMentions(content)
    expect(mentions).toContain('pothos')
    expect(mentions).toContain('snake plant')
    expect(mentions).toContain('peace lily')
  })

  it('should be case-insensitive', () => {
    const content = 'My MONSTERA DELICIOSA is huge! I also have a Pothos.'
    const mentions = extractPlantMentions(content)
    expect(mentions).toContain('monstera deliciosa')
    expect(mentions).toContain('pothos')
  })

  it('should return unique results', () => {
    const content =
      'My monstera is great. I love my monstera. Another monstera update.'
    const mentions = extractPlantMentions(content)
    const monsteraCount = mentions.filter((m) => m === 'monstera').length
    expect(monsteraCount).toBe(1)
  })
})

describe('extractPrimaryPlantType', () => {
  it('should return undefined when no plants are found', () => {
    const content = 'This article discusses general garden tools.'
    expect(extractPrimaryPlantType(content)).toBeUndefined()
  })

  it('should return the most specific name when both specific and generic match', () => {
    const content =
      'The golden pothos is a variety of pothos that grows quickly.'
    const primary = extractPrimaryPlantType(content)
    expect(primary).toBe('golden pothos')
  })
})
