import { basename } from 'node:path'
import { Array, Option } from 'effect'
import { configDefaults, defineConfig } from 'vitest/config'
import { BaseSequencer, type TestSpecification } from 'vitest/node'
import { MEASURED_MS } from './src/__tests__/integration/durations'
import { balancedShards, suiteCost } from './src/__tests__/integration/shards'
import { base } from './vitest.config'

const measuredCost = suiteCost(MEASURED_MS)

// `--shard` of Vitest deals the files out by the hash of their path, which put
// 84 s of cases in one shard of four and 27 s in another. This one deals them
// out by what they cost, and still gives every file to exactly one shard.
class ShardsOfEqualCost extends BaseSequencer {
  override async shard(specs: TestSpecification[]) {
    const { shard } = this.ctx.config
    if (!shard) return specs
    const mine = Option.getOrElse(
      Array.get(
        balancedShards(
          Array.map(specs, (spec) => spec.moduleId),
          (file) => measuredCost(basename(file)),
          shard.count
        ),
        shard.index - 1
      ),
      () => []
    )
    return Array.filter(specs, (spec) => Array.contains(mine, spec.moduleId))
  }
}

export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ['src/__tests__/integration/**/*.test.ts'],
    exclude: configDefaults.exclude,
    fileParallelism: false,
    sequence: { sequencer: ShardsOfEqualCost },
  },
})
