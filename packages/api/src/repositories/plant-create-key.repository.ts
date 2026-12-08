import * as PgDrizzle from '@lily/db/effect-drizzle'
import { plantCreateKeys } from '@lily/db/schema'
import type { IdempotencyKey } from '@lily/shared/plant'
import { and, eq, lt, sql } from 'drizzle-orm'
import { Array, Context, Effect, Layer, Option, pipe } from 'effect'
import type { SqlError } from 'effect/sql/SqlError'

export interface PlantCreateKey {
  readonly userId: string
  readonly key: IdempotencyKey
  readonly requestHash: string
  readonly plantId: string
}

export interface HeldPlantCreateKey {
  readonly requestHash: string
  readonly plantId: string
  /** The create's photo and award have run. */
  readonly settled: boolean
}

export interface IPlantCreateKeyRepository {
  readonly deleteOlderThan: (
    userId: string,
    cutoff: Date
  ) => Effect.Effect<void, SqlError>
  readonly find: (
    userId: string,
    key: IdempotencyKey
  ) => Effect.Effect<HeldPlantCreateKey | null, SqlError>
  /** Records the key, and answers false when the user already holds it. */
  readonly claim: (row: PlantCreateKey) => Effect.Effect<boolean, SqlError>
  readonly forget: (
    userId: string,
    key: IdempotencyKey
  ) => Effect.Effect<void, SqlError>
  readonly settle: (
    userId: string,
    key: IdempotencyKey
  ) => Effect.Effect<void, SqlError>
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
            settledAt: plantCreateKeys.settledAt,
          })
          .from(plantCreateKeys)
          .where(ofUser(userId, key))
        return pipe(
          Array.head(rows),
          Option.map(({ settledAt, ...row }) => ({
            ...row,
            settled: settledAt !== null,
          })),
          Option.getOrNull
        )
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

      forget: Effect.fn('PlantCreateKeyRepository.forget')(function* (
        userId: string,
        key: IdempotencyKey
      ) {
        yield* db.delete(plantCreateKeys).where(ofUser(userId, key))
      }),

      settle: Effect.fn('PlantCreateKeyRepository.settle')(function* (
        userId: string,
        key: IdempotencyKey
      ) {
        yield* db
          .update(plantCreateKeys)
          .set({ settledAt: sql`now()` })
          .where(ofUser(userId, key))
      }),
    }
  })
)
