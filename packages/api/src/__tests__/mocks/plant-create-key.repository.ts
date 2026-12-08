import {
  type PlantCreateKey,
  PlantCreateKeyRepository,
} from '@lily/api/repositories/plant-create-key.repository'
import { Array, Clock, Effect, Layer, Option } from 'effect'

export type StoredPlantCreateKey = PlantCreateKey & { readonly createdAt: Date }

export const createMockPlantCreateKeyRepository = (
  rows: StoredPlantCreateKey[] = []
): Layer.Layer<PlantCreateKeyRepository> =>
  Layer.succeed(
    PlantCreateKeyRepository,
    PlantCreateKeyRepository.of({
      deleteOlderThan: (userId, cutoff) =>
        Effect.sync(() => {
          const kept = Array.filter(
            rows,
            (row) => row.userId !== userId || row.createdAt >= cutoff
          )
          rows.splice(0, rows.length, ...kept)
        }),
      find: (userId, key) =>
        Effect.succeed(
          Option.getOrNull(
            Array.findFirst(
              rows,
              (row) => row.userId === userId && row.key === key
            )
          )
        ),
      claim: (row) =>
        Effect.flatMap(Clock.currentTimeMillis, (now) =>
          Effect.sync(() => {
            const held = Array.some(
              rows,
              (stored) => stored.userId === row.userId && stored.key === row.key
            )
            if (!held) rows.push({ ...row, createdAt: new Date(now) })
            return !held
          })
        ),
    })
  )
