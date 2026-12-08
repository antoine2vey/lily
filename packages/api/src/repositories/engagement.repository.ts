import {
  type StoredSchedule,
  seeLivingPlantCare,
} from '@lily/api/contexts/care'
import { careTimezoneSql } from '@lily/api/repositories/helpers/care-timezone'
import { heldBy } from '@lily/api/repositories/helpers/care-visibility'
import { isLivingPlant } from '@lily/api/repositories/helpers/living-plant'
import { extractCount } from '@lily/api/repositories/helpers/pagination'
import { isReachableUser } from '@lily/api/repositories/helpers/reachable-user'
import { hasUserOwner } from '@lily/api/repositories/helpers/user-owner'
import * as PgDrizzle from '@lily/db/effect-drizzle'
import {
  careLogs,
  notifications,
  plantCareSchedules,
  plantPhotos,
  plants,
  userSubscriptions,
  users,
} from '@lily/db/schema'
import {
  CARE_TOPICS,
  CareDay,
  type LanguageCode,
  startOfWeek,
  type VacationStatus,
  type ZoneName,
} from '@lily/shared'
import { and, count, desc, eq, gte, inArray, or, sql } from 'drizzle-orm'
import {
  Array,
  Context,
  DateTime,
  Effect,
  Layer,
  Option,
  Order,
  pipe,
  Record,
} from 'effect'
import type { SqlError } from 'effect/sql/SqlError'

export interface UserWithSettings {
  readonly id: string
  readonly tips: boolean
  readonly personalizedTips: boolean
  readonly timezone: ZoneName | null
  readonly doNotDisturb: boolean
  readonly doNotDisturbStart: string | null
  readonly doNotDisturbEnd: string | null
  readonly language: LanguageCode
  readonly createdAt: Date
  readonly vacationStatus: VacationStatus
  readonly vacationStart: Date | null
  readonly vacationEnd: Date | null
}

export interface TipFatigueNotification {
  readonly userId: string
  readonly kind: 'tip' | 'careReminder'
  readonly createdAt: Date
}

export interface PlantWithoutRecentPhoto {
  readonly plantId: string
  readonly plantName: string
  readonly userId: string
  readonly lastPhotoAt: Date | null
  readonly dateAdded: Date
}

export interface PlantAnniversary {
  readonly plantId: string
  readonly plantName: string
  readonly userId: string
  readonly dateAdded: Date
}

export interface TrialingUser {
  readonly id: string
  readonly timezone: ZoneName | null
  readonly doNotDisturb: boolean
  readonly doNotDisturbStart: string | null
  readonly doNotDisturbEnd: string | null
  readonly language: LanguageCode
  readonly trialEndsAt: Date
}

export interface IEngagementRepository {
  readonly getUsersWithTipsEnabled: Effect.Effect<
    ReadonlyArray<UserWithSettings>,
    SqlError
  >
  readonly getLastCareDate: (
    userId: string
  ) => Effect.Effect<Date | null, SqlError>
  readonly getPlantCountForUser: (
    userId: string
  ) => Effect.Effect<number, SqlError>
  readonly getPlantNamesForUser: (
    userId: string
  ) => Effect.Effect<ReadonlyArray<string>, SqlError>
  readonly getPlantsWithoutRecentPhoto: (
    userId: string,
    beforeDate: Date
  ) => Effect.Effect<ReadonlyArray<PlantWithoutRecentPhoto>, SqlError>
  /**
   * Every daily tip recorded since `tipsSince` and every care reminder
   * recorded since `careRemindersSince`, for all users, in one query.
   */
  readonly getTipFatigueNotifications: (window: {
    readonly tipsSince: Date
    readonly careRemindersSince: Date
  }) => Effect.Effect<ReadonlyArray<TipFatigueNotification>, SqlError>
  readonly getUsersWithCareRemindersEnabled: Effect.Effect<
    ReadonlyArray<UserWithSettings>,
    SqlError
  >
  readonly getUsersWithWeeklyDigestEnabled: Effect.Effect<
    ReadonlyArray<UserWithSettings>,
    SqlError
  >
  readonly getTrialingUsersWithTrialEndingSoon: (
    daysLeft: number
  ) => Effect.Effect<ReadonlyArray<TrialingUser>, SqlError>
  readonly getPlantsWithAnniversary: (
    monthsAgo: readonly number[]
  ) => Effect.Effect<ReadonlyArray<PlantAnniversary>, SqlError>
  readonly getHealthyPlantCountForUser: (
    userId: string
  ) => Effect.Effect<number, SqlError>
  readonly getCareLogsCountForWeek: (
    userId: string,
    timezone: ZoneName
  ) => Effect.Effect<number, SqlError>
}

export class EngagementRepository extends Context.Service<
  EngagementRepository,
  IEngagementRepository
>()('EngagementRepository') {}

export const EngagementRepositoryLive = Layer.effect(
  EngagementRepository,
  Effect.gen(function* () {
    const db = yield* PgDrizzle.PgDrizzle

    const reachable = isReachableUser()

    const userSettingsSelection = {
      id: users.id,
      tips: users.tips,
      personalizedTips: users.personalizedTips,
      timezone: users.timezone,
      doNotDisturb: users.doNotDisturb,
      doNotDisturbStart: users.doNotDisturbStart,
      doNotDisturbEnd: users.doNotDisturbEnd,
      language: users.language,
      createdAt: users.createdAt,
      vacationStatus: users.vacationStatus,
      vacationStart: users.vacationStart,
      vacationEnd: users.vacationEnd,
    }

    return {
      getUsersWithTipsEnabled: Effect.suspend(() =>
        db
          .select(userSettingsSelection)
          .from(users)
          .where(and(eq(users.tips, true), reachable))
      ).pipe(Effect.withSpan('EngagementRepository.getUsersWithTipsEnabled')),

      // Two reads, because one OR across care_logs and plants plans as a
      // sequential scan of both tables.
      getLastCareDate: Effect.fn('EngagementRepository.getLastCareDate')(
        function* (userId: string) {
          const performed = yield* db
            .select({ date: careLogs.date })
            .from(careLogs)
            .where(eq(careLogs.performedByUserId, userId))
            .orderBy(desc(careLogs.date))
            .limit(1)
          const held = yield* db
            .select({ date: careLogs.date })
            .from(careLogs)
            .innerJoin(plants, eq(careLogs.plantId, plants.id))
            .where(heldBy(userId))
            .orderBy(desc(careLogs.date))
            .limit(1)

          return pipe(
            Array.appendAll(performed, held),
            Array.map((r) => r.date),
            Array.match({
              onEmpty: () => null,
              onNonEmpty: Array.max(Order.Date),
            })
          )
        }
      ),

      getPlantCountForUser: Effect.fn(
        'EngagementRepository.getPlantCountForUser'
      )(function* (userId: string) {
        const [result] = yield* db
          .select({ value: count() })
          .from(plants)
          .where(and(eq(plants.userId, userId), isLivingPlant()))

        return pipe(
          Option.fromNullishOr(result),
          Option.flatMap((r) => Option.fromNullishOr(r.value)),
          Option.getOrElse(() => 0)
        )
      }),

      getPlantNamesForUser: Effect.fn(
        'EngagementRepository.getPlantNamesForUser'
      )(function* (userId: string) {
        const rows = yield* db
          .select({ name: plants.name })
          .from(plants)
          .where(and(eq(plants.userId, userId), isLivingPlant()))

        return Array.map(rows, (r) => r.name)
      }),

      getPlantsWithoutRecentPhoto: Effect.fn(
        'EngagementRepository.getPlantsWithoutRecentPhoto'
      )(function* (userId: string, beforeDate: Date) {
        const rows = yield* db
          .select({
            plantId: plants.id,
            plantName: plants.name,
            userId: plants.userId,
            lastPhotoAt: sql<Date | null>`MAX(${plantPhotos.takenAt})`.as(
              'last_photo_at'
            ),
            dateAdded: plants.dateAdded,
          })
          .from(plants)
          .leftJoin(plantPhotos, eq(plantPhotos.plantId, plants.id))
          .where(and(eq(plants.userId, userId), isLivingPlant()))
          .groupBy(plants.id, plants.name, plants.userId, plants.dateAdded)
          .having(
            sql`(MAX(${plantPhotos.takenAt}) IS NOT NULL AND MAX(${plantPhotos.takenAt}) < ${beforeDate}) OR (MAX(${plantPhotos.takenAt}) IS NULL AND ${plants.dateAdded} < ${beforeDate})`
          )

        return Array.filter(rows, hasUserOwner)
      }),

      getTipFatigueNotifications: Effect.fn(
        'EngagementRepository.getTipFatigueNotifications'
      )(function* (window: {
        readonly tipsSince: Date
        readonly careRemindersSince: Date
      }) {
        const rows = yield* db
          .select({
            userId: notifications.userId,
            type: notifications.type,
            createdAt: notifications.createdAt,
          })
          .from(notifications)
          .where(
            or(
              // A tip that failed counts too: the failure already raised a
              // dead letter, and a retry would raise one each hour.
              and(
                eq(notifications.type, 'daily_tip'),
                gte(notifications.createdAt, window.tipsSince)
              ),
              and(
                inArray(notifications.type, [...CARE_TOPICS]),
                inArray(notifications.status, ['pending', 'queued', 'sent']),
                gte(notifications.createdAt, window.careRemindersSince)
              )
            )
          )
        return Array.map(
          rows,
          ({ userId, type, createdAt }): TipFatigueNotification => ({
            userId,
            kind: type === 'daily_tip' ? 'tip' : 'careReminder',
            createdAt,
          })
        )
      }),

      getUsersWithCareRemindersEnabled: Effect.suspend(() =>
        db
          .select(userSettingsSelection)
          .from(users)
          .where(and(eq(users.careReminders, true), reachable))
      ).pipe(
        Effect.withSpan('EngagementRepository.getUsersWithCareRemindersEnabled')
      ),

      getUsersWithWeeklyDigestEnabled: Effect.suspend(() =>
        db
          .select(userSettingsSelection)
          .from(users)
          .where(and(eq(users.weeklyDigest, true), reachable))
      ).pipe(
        Effect.withSpan('EngagementRepository.getUsersWithWeeklyDigestEnabled')
      ),

      getTrialingUsersWithTrialEndingSoon: Effect.fn(
        'EngagementRepository.getTrialingUsersWithTrialEndingSoon'
      )(function* (daysLeft: number) {
        const rows = yield* db
          .select({
            id: users.id,
            timezone: users.timezone,
            doNotDisturb: users.doNotDisturb,
            doNotDisturbStart: users.doNotDisturbStart,
            doNotDisturbEnd: users.doNotDisturbEnd,
            language: users.language,
            trialEndsAt: userSubscriptions.trialEndsAt,
          })
          .from(users)
          .innerJoin(userSubscriptions, eq(users.id, userSubscriptions.userId))
          .where(
            and(
              eq(userSubscriptions.status, 'trialing'),
              reachable,
              sql`${userSubscriptions.trialEndsAt} >= NOW() + INTERVAL '${sql.raw(String(daysLeft - 1))} days' + INTERVAL '12 hours'`,
              sql`${userSubscriptions.trialEndsAt} < NOW() + INTERVAL '${sql.raw(String(daysLeft))} days' + INTERVAL '12 hours'`
            )
          )

        return Array.getSomes(
          Array.map(rows, (r) =>
            pipe(
              Option.fromNullishOr(r.trialEndsAt),
              Option.map((trialEndsAt) => ({
                id: r.id,
                timezone: r.timezone,
                doNotDisturb: r.doNotDisturb,
                doNotDisturbStart: r.doNotDisturbStart,
                doNotDisturbEnd: r.doNotDisturbEnd,
                language: r.language as LanguageCode,
                trialEndsAt,
              }))
            )
          )
        )
      }),

      getPlantsWithAnniversary: Effect.fn(
        'EngagementRepository.getPlantsWithAnniversary'
      )(function* (monthsAgo: readonly number[]) {
        if (Array.isReadonlyArrayEmpty(monthsAgo)) return []

        const conditions = Array.map(
          monthsAgo,
          (months) =>
            sql`DATE(${plants.dateAdded}) = CURRENT_DATE - INTERVAL '${sql.raw(String(months))} months'`
        )

        const rows = yield* db
          .select({
            plantId: plants.id,
            plantName: plants.name,
            userId: plants.userId,
            dateAdded: plants.dateAdded,
          })
          .from(plants)
          .innerJoin(users, eq(users.id, plants.userId))
          .where(
            and(
              isLivingPlant(),
              reachable,
              sql`(${sql.join(conditions, sql` OR `)})`
            )
          )

        return Array.filter(rows, hasUserOwner)
      }),

      getHealthyPlantCountForUser: Effect.fn(
        'EngagementRepository.getHealthyPlantCountForUser'
      )(function* (userId: string) {
        const rows = yield* db
          .select({
            id: plants.id,
            health: plants.health,
            careTimezone: careTimezoneSql,
            careType: plantCareSchedules.careType,
            frequencyDays: plantCareSchedules.frequencyDays,
            lastCareAt: plantCareSchedules.lastCareAt,
            nextCareAt: plantCareSchedules.nextCareAt,
            dueDay: plantCareSchedules.dueDay,
          })
          .from(plants)
          .leftJoin(
            plantCareSchedules,
            eq(plantCareSchedules.plantId, plants.id)
          )
          .where(and(heldBy(userId), isLivingPlant()))
        const now = yield* DateTime.now
        return pipe(
          Array.groupBy(rows, (row) => row.id),
          Record.values,
          Array.filter((plantRows) => {
            const { health } = seeLivingPlantCare(
              plantRows[0].health,
              Array.flatMap(
                plantRows,
                (row): Array<StoredSchedule> =>
                  row.careType !== null &&
                  row.frequencyDays !== null &&
                  row.nextCareAt !== null &&
                  row.dueDay !== null
                    ? [
                        {
                          careType: row.careType,
                          frequencyDays: row.frequencyDays,
                          lastCareAt: row.lastCareAt,
                          nextCareAt: row.nextCareAt,
                          dueDay: CareDay.make(row.dueDay),
                        },
                      ]
                    : []
              ),
              plantRows[0].careTimezone,
              now
            )
            return health === 'THRIVING' || health === 'HEALTHY'
          }),
          Array.length
        )
      }),

      getCareLogsCountForWeek: Effect.fn(
        'EngagementRepository.getCareLogsCountForWeek'
      )(function* (userId: string, timezone: ZoneName) {
        const monday = startOfWeek(yield* DateTime.now, timezone)
        const result = yield* db
          .select({ value: count() })
          .from(careLogs)
          .where(
            and(
              eq(careLogs.performedByUserId, userId),
              gte(careLogs.date, DateTime.toDateUtc(monday))
            )
          )
        return extractCount(result)
      }),
    }
  })
)
