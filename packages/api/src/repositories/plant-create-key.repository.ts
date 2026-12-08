import * as PgDrizzle from '@lily/db/effect-drizzle'
import { plantCreateKeys } from '@lily/db/schema'
import type { IdempotencyKey } from '@lily/shared/plant'
import { and, eq, lt } from 'drizzle-orm'
import { Array, Context, Effect, Layer, Option } from 'effect'
import type { SqlError } from 'effect/sql/SqlError'

export interface PlantCreateKey {
  readonly userId: string
  readonly key: IdempotencyKey
  readonly requestHash: string
  readonly plantId: string
}

export interface IPlantCreateKeyRepository {
  readonly deleteOlderThan: (
    userId: string,
    cutoff: Date
  ) => Effect.Effect<void, SqlError>
  readonly find: (
    userId: string,
    key: IdempotencyKey
  ) => Effect.Effect<
    Pick<PlantCreateKey, 'requestHash' | 'plantId'> | null,
    SqlError
  >
  /** Records the key, and answers false when the user already holds it. */
  readonly claim: (row: PlantCreateKey) => Effect.Effect<boolean, SqlError>
}

export class PlantCreateKeyRepository extends Context.Service<
  PlantCreateKeyRepository,
  IPlantCreateKeyRepository
>()('PlantCreateKeyRepository') {}

const ofUser = (userId: string, key: IdempotencyKey) =>
  and(eq(plantCreateKeys.userId, userId), eq(plantCreateKeys.key, key))

export const PlantCreateKeyRepositoryLive = Layer.effect(
  PlantCreateKeyRepository,
  Effect.gen(function* () {
    const db = yield* PgDrizzle.PgDrizzle

    return {
      deleteOlderThan: Effect.fn('PlantCreateKeyRepository.deleteOlderThan')(
        function* (userId: string, cutoff: Date) {
          yield* db
            .delete(plantCreateKeys)
            .where(
              and(
                eq(plantCreateKeys.userId, userId),
                lt(plantCreateKeys.createdAt, cutoff)
              )
            )
        }
      ),

      find: Effect.fn('PlantCreateKeyRepository.find')(function* (
        userId: string,
        key: IdempotencyKey
      ) {
        const rows = yield* db
          .select({
            requestHash: plantCreateKeys.requestHash,
            plantId: plantCreateKeys.plantId,
          })
          .from(plantCreateKeys)
          .where(ofUser(userId, key))
        return Option.getOrNull(Array.head(rows))
      }),

      claim: Effect.fn('PlantCreateKeyRepository.claim')(function* (
        row: PlantCreateKey
      ) {
        const inserted = yield* db
          .insert(plantCreateKeys)
          .values(row)
          .onConflictDoNothing()
          .returning({ key: plantCreateKeys.key })
        return Array.isArrayNonEmpty(inserted)
      }),
    }
  })
)
