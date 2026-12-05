import { Array, Option, Order, pipe, Record } from 'effect'

interface Shard {
  readonly cost: number
  readonly files: ReadonlyArray<string>
}

// What a suite costs beyond its cases: the worker Vitest starts for it and
// the modules it imports.
const PER_SUITE_MS = 450
const UNMEASURED_MS = 1000

/** The cost of a suite from the milliseconds its cases took, by file name. */
export const suiteCost =
  (measuredMs: Readonly<Record<string, number>>) => (fileName: string) =>
    PER_SUITE_MS +
    Option.getOrElse(Record.get(measuredMs, fileName), () => UNMEASURED_MS)

const byCost = Order.mapInput(Order.Number, (shard: Shard) => shard.cost)

/**
 * Splits `files` into `count` shards of about the same total cost: the
 * costliest file first, each into the shard that is lightest so far. Every
 * file lands in exactly one shard, whatever `costOf` answers.
 */
export const balancedShards = (
  files: ReadonlyArray<string>,
  costOf: (file: string) => number,
  count: number
): ReadonlyArray<ReadonlyArray<string>> =>
  pipe(
    files,
    Array.sortBy(
      Order.mapInput(Order.Number, (file: string) => -costOf(file)),
      Order.String
    ),
    Array.reduce(
      Array.makeBy(count, (): Shard => ({ cost: 0, files: [] })),
      (shards, file) => {
        const lightest = Array.min(shards, byCost)
        return Array.map(shards, (shard) =>
          shard === lightest
            ? {
                cost: shard.cost + costOf(file),
                files: Array.append(shard.files, file),
              }
            : shard
        )
      }
    ),
    Array.map((shard) => shard.files)
  )
