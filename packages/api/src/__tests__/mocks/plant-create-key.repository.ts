import {
  type PlantCreateKey,
  PlantCreateKeyRepository,
} from '@lily/api/repositories/plant-create-key.repository'
import { Array, Clock, Effect, Layer, Option, pipe } from 'effect'

export type StoredPlantCreateKey = PlantCreateKey & {
  readonly createdAt: Date
  settled: boolean
}

export const createMockPlantCreateKeyRepository = (
  rows: StoredPlantCreateKey[] = []
): Layer.Layer<PlantCreateKeyRepository> => {
  const keep = (kept: (row: StoredPlantCreateKey) => boolean) =>
    Effect.sync(() => {
      rows.splice(0, rows.length, ...Array.filter(rows, kept))
    })
  const held = (userId: string, key: string) =>
    Array.findFirst(rows, (row) => row.userId === userId && row.key === key)

  return Layer.succeed(
    PlantCreateKeyRepository,
    PlantCreateKeyRepository.of({
      deleteOlderThan: (userId, cutoff) =>
        keep((row) => row.userId !== userId || row.createdAt >= cutoff),
      find: (userId, key) =>
        Effect.sync(() =>
          pipe(
            held(userId, key),
            Option.map(({ requestHash, plantId, settled }) => ({
              requestHash,
              plantId,
              settled,
            })),
            Option.getOrNull
          )
        ),
      claim: (row) =>
        Effect.flatMap(Clock.currentTimeMillis, (now) =>
          Effect.sync(() => {
            const taken = Option.isSome(held(row.userId, row.key))
            if (!taken) {
              rows.push({ ...row, createdAt: new Date(now), settled: false })
            }
            return !taken
          })
        ),
      forget: (userId, key) =>
        keep((row) => row.userId !== userId || row.key !== key),
      settle: (userId, key) =>
        Effect.sync(() => {
          Option.map(held(userId, key), (row) => {
            row.settled = true
          })
        }),
    })
  )
}
