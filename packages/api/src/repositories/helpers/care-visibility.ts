import type * as PgDrizzle from '@lily/db/effect-drizzle'
import { canopyMembers, canopyPlantMutes, plants } from '@lily/db/schema'
import { and, eq, notExists, or, type SQLWrapper, sql } from 'drizzle-orm'

type Db = PgDrizzle.PgDrizzle['Service']

export const caredForBy = (db: Db, userId: string, canopyId: string | null) =>
  canopyId === null
    ? eq(plants.userId, userId)
    : or(
        eq(plants.userId, userId),
        and(
          eq(plants.canopyId, canopyId),
          notExists(
            db
              .select({ userId: canopyPlantMutes.userId })
              .from(canopyPlantMutes)
              .where(
                and(
                  eq(canopyPlantMutes.userId, userId),
                  eq(canopyPlantMutes.plantId, plants.id)
                )
              )
          )
        )
      )

// A user is in one Canopy at most (`canopy_members_user_id_unique`). The
// scalar subquery lets Postgres OR the two plant indexes, where `IN` under
// `OR` scans every plant.
export const heldBy = (userId: SQLWrapper | string) =>
  sql`(${plants.userId} = ${userId} OR ${plants.canopyId} = (SELECT ${canopyMembers.canopyId} FROM ${canopyMembers} WHERE ${canopyMembers.userId} = ${userId}))`
