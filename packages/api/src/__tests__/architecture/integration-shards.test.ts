import {
  balancedShards,
  suiteCost,
} from '@lily/api/__tests__/integration/shards'
import { Array, Order } from 'effect'
import { describe, expect, it } from 'vitest'

const MEASURED_MS = { slow: 30_000, 'slow-too': 20_000, mid: 6000, quick: 200 }
const SUITES = [
  'slow',
  'slow-too',
  'mid',
  'quick',
  ...Array.makeBy(20, (n) => `unmeasured-${n}`),
]
const costOf = suiteCost(MEASURED_MS)

describe('balancedShards', () => {
  it.each([1, 2, 3, 4, 5, 7, 30])(
    'puts every suite, measured or not, in exactly one of %i shards',
    (count) => {
      const shards = balancedShards(SUITES, costOf, count)

      expect(shards).toHaveLength(count)
      expect(Array.sort(Array.flatten(shards), Order.String)).toEqual(
        Array.sort(SUITES, Order.String)
      )
    }
  )

  it('gives each slow suite a shard of its own and splits the rest evenly', () => {
    const costs = Array.map(balancedShards(SUITES, costOf, 4), (shard) =>
      Array.reduce(shard, 0, (total, suite) => total + costOf(suite))
    )

    expect(costs).toEqual([30_450, 20_450, 18_050, 18_050])
  })
})
