import {
  Delegation,
  type DelegationWrite,
  type OpenFacts,
  type OpenRequest,
  type Party,
  type Status,
  type Terms,
} from '@lily/api/contexts/absence/domain/delegation'
import {
  type Held,
  type StoredVacation,
  Vacation,
  type VacationWrite,
  vacationOf,
} from '@lily/api/contexts/absence/domain/vacation'
import { Care, DueMove } from '@lily/api/contexts/care'
import {
  lockRows,
  lockRowsNamed,
  lockUsers,
  pinAccounts,
} from '@lily/api/kernel/locks'
import type { Transaction } from '@lily/api/kernel/transact'
import { Transition, transitionDecided } from '@lily/api/kernel/transition'
import { expectWritten } from '@lily/api/kernel/written'
import { CanopyRepository } from '@lily/api/repositories/canopy.repository'
import { isLivingPlant } from '@lily/api/repositories/helpers/living-plant'
import { ownerOf } from '@lily/api/repositories/helpers/plant-owner'
import { isReachableUser } from '@lily/api/repositories/helpers/reachable-user'
import { tending } from '@lily/api/repositories/helpers/tending'
import {
  exceptReminders,
  NotificationRepository,
} from '@lily/api/repositories/notification.repository'
import { resolveTimezone } from '@lily/api/services/helpers/resolve-timezone'
import * as PgDrizzle from '@lily/db/effect-drizzle'
import {
  careDelegations,
  delegationPlants,
  plants,
  users,
} from '@lily/db/schema'
import {
  CARE_TYPES,
  CareDays,
  type DelegationStatus,
  type LanguageCode,
  nowAsDate,
  PickedDays,
  type UserStatus,
  VACATION_MUTED_TOPICS,
  type VacationFields,
  type VacationStatus,
  ZoneName,
} from '@lily/shared'
import {
  and,
  asc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  lte,
  notExists,
  or,
  type SQL,
  sql,
} from 'drizzle-orm'
import {
  Array,
  Context,
  DateTime,
  Effect,
  Layer,
  Match,
  Option,
  pipe,
  String,
} from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import type { SqlError } from 'effect/sql/SqlError'

export type AbsenceWrite = DelegationWrite | VacationWrite

export type Edge = 'start' | 'end'

export interface Releasable {
  readonly openDelegations: ReadonlyArray<Delegation>
  readonly vacation: Option.Option<Held>
}

export class AbsenceStore extends Context.Service<
  AbsenceStore,
  {
    readonly lockForOpening: (
      request: OpenRequest
    ) => Effect.Effect<Option.Option<OpenFacts>, SqlError, Transaction>
    readonly lockDelegation: (
      delegationId: string
    ) => Effect.Effect<Option.Option<Delegation>, SqlError, Transaction>
    readonly dueDelegations: (
      edge: Edge,
      now: DateTime.Utc
    ) => Effect.Effect<ReadonlyArray<string>, SqlError>
    readonly lockVacation: (
      userId: string,
      now: DateTime.Utc
    ) => Effect.Effect<Option.Option<Held>, SqlError, Transaction>
    readonly dueVacations: (
      edge: Edge,
      now: DateTime.Utc
    ) => Effect.Effect<ReadonlyArray<string>, SqlError>
    readonly holdForDeletion: (
      userId: string
    ) => Effect.Effect<void, SqlError, Transaction>
    readonly lockForRelease: (
      userId: string,
      now: DateTime.Utc
    ) => Effect.Effect<Releasable, SqlError, Transaction>
    readonly apply: (
      writes: ReadonlyArray<AbsenceWrite>
    ) => Effect.Effect<void, SqlError, Transaction>
  }
>()('absence/AbsenceStore') {}

export const OPEN_STATUSES = [
  'pending',
  'accepted',
  'active',
] as const satisfies ReadonlyArray<DelegationStatus>

export const DELEGATION_IN = {
  pending: Delegation.Pending,
  accepted: Delegation.Accepted,
  active: Delegation.Active,
  rejected: Delegation.Rejected,
  canceled: Delegation.Canceled,
  completed: Delegation.Completed,
} satisfies Record<DelegationStatus, (terms: Terms) => Delegation>

export const statusOf = (status: Status): DelegationStatus =>
  String.uncapitalize(status)

type Stamp = 'respondedAt' | 'canceledAt' | 'completedAt'

export const STAMPED_ON_REACHING = {
  Pending: Option.none(),
  Accepted: Option.some('respondedAt'),
  Rejected: Option.some('respondedAt'),
  Active: Option.none(),
  Canceled: Option.some('canceledAt'),
  Completed: Option.some('completedAt'),
} satisfies Record<Status, Option.Option<Stamp>>

export const stampOf = (
  to: Status,
  at: DateTime.Utc
): Partial<Record<Stamp, Date>> =>
  Option.match(STAMPED_ON_REACHING[to], {
    onNone: () => ({}),
    onSome: (stamp) => ({ [stamp]: DateTime.toDateUtc(at) }),
  })

export const DUE_AT = {
  start: {
    statuses: ['pending', 'accepted'],
    passed: careDelegations.startDate,
  },
  end: { statuses: ['active'], passed: careDelegations.endDate },
} as const satisfies Record<
  Edge,
  {
    readonly statuses: ReadonlyArray<DelegationStatus>
    readonly passed:
      | typeof careDelegations.startDate
      | typeof careDelegations.endDate
  }
>

const asInstant = (date: Date | null) =>
  Option.map(Option.fromNullishOr(date), DateTime.fromDateUnsafe)

export const storedVacationOf = (row: VacationFields): StoredVacation => ({
  status: row.vacationStatus,
  start: asInstant(row.vacationStart),
  end: asInstant(row.vacationEnd),
})

export const vacationColumnsOf: (vacation: Vacation) => VacationFields =
  Vacation.$match({
    None: () => ({
      vacationStatus: 'none' as const,
      vacationStart: null,
      vacationEnd: null,
    }),
    Scheduled: ({ start, end }) => ({
      vacationStatus: 'scheduled' as const,
      vacationStart: DateTime.toDateUtc(start),
      vacationEnd: DateTime.toDateUtc(end),
    }),
    Active: ({ start, end }) => ({
      vacationStatus: 'active' as const,
      vacationStart: DateTime.toDateUtc(start),
      vacationEnd: DateTime.toDateUtc(end),
    }),
  })

interface AccountRow extends VacationFields {
  readonly id: string
  readonly status: UserStatus
  readonly timezone: ZoneName | null
}

export const vacationLeftOn = (
  account: AccountRow,
  now: DateTime.Utc
): Held => ({
  userId: account.id,
  timezone: resolveTimezone(account.timezone),
  stored: storedVacationOf(account),
  vacation: vacationOf(storedVacationOf(account), now),
})

export const heldVacationOf = (
  account: AccountRow,
  now: DateTime.Utc
): Option.Option<Held> =>
  account.status === 'active'
    ? Option.some(vacationLeftOn(account, now))
    : Option.none()

export const VACATION_DUE_AT = {
  start: { status: 'scheduled', passed: users.vacationStart },
  end: { status: 'active', passed: users.vacationEnd },
} as const satisfies Record<
  Edge,
  {
    readonly status: VacationStatus
    readonly passed: typeof users.vacationStart | typeof users.vacationEnd
  }
>

const UTC = ZoneName.make('UTC')

/**
 * No zone is a whole day ahead of UTC, so today is at most the day after the
 * UTC day anywhere. The query takes every row whose picked day may have begun
 * somewhere, and the zone of each row decides.
 */
const latestDayBegunAnywhere = (now: DateTime.Utc) =>
  DateTime.toDateUtc(
    CareDays.startOf(CareDays.addDays(CareDays.today(UTC, now), 1), UTC)
  )

const idsWhoseDayHasBegun =
  (now: DateTime.Utc) =>
  (
    rows: ReadonlyArray<{
      readonly id: string
      readonly picked: Date | null
      readonly timezone: ZoneName | null
    }>
  ): ReadonlyArray<string> =>
    Array.map(
      Array.filter(rows, (row) =>
        Option.exists(asInstant(row.picked), (picked) =>
          PickedDays.hasBegun(picked, resolveTimezone(row.timezone), now)
        )
      ),
      (row) => row.id
    )

const storedAt = (
  column: typeof users.vacationStart | typeof users.vacationEnd,
  instant: Option.Option<DateTime.Utc>
) =>
  Option.match(instant, {
    onNone: () => isNull(column),
    onSome: (at) => eq(column, DateTime.toDateUtc(at)),
  })

const toParty = (row: {
  readonly id: string
  readonly name: string | null
  readonly language: LanguageCode
  readonly timezone: ZoneName | null
}): Party => ({
  id: row.id,
  name: Option.fromNullishOr(row.name),
  language: row.language,
  timezone: resolveTimezone(row.timezone),
})

export const AbsenceStoreLive = Layer.effect(
  AbsenceStore,
  Effect.gen(function* () {
    const db = yield* PgDrizzle.PgDrizzle
    const client = yield* SqlClient.SqlClient
    const canopies = yield* CanopyRepository
    const care = yield* Care
    const notifications = yield* NotificationRepository

    const partyColumns = {
      id: users.id,
      name: users.name,
      language: users.language,
      timezone: users.timezone,
    }

    const partiesHeldAgainstDeletion = (userIds: ReadonlyArray<string>) =>
      Effect.map(
        pinAccounts(
          db
            .select(partyColumns)
            .from(users)
            .where(inArray(users.id, Array.dedupe(userIds)))
        ),
        (rows) => new Map(Array.map(rows, (row) => [row.id, toParty(row)]))
      )

    const plantsHeldAgainstDeletion = (plantIds: ReadonlyArray<string>) =>
      Array.isReadonlyArrayEmpty(plantIds)
        ? Effect.succeed([])
        : Effect.map(
            lockRowsNamed(
              'Plant',
              'key share',
              plantIds,
              db
                .select({
                  id: plants.id,
                  userId: plants.userId,
                  canopyId: plants.canopyId,
                  diedAt: plants.diedAt,
                })
                .from(plants)
                .where(inArray(plants.id, Array.dedupe(plantIds)))
            ),
            Array.map((row) => ({
              id: row.id,
              owner: ownerOf(row),
              living: row.diedAt === null,
            }))
          )

    const plantsWithAnOpenDelegationDuring = (request: OpenRequest) =>
      Array.isReadonlyArrayEmpty(request.plantIds)
        ? Effect.succeed([])
        : Effect.map(
            db
              .selectDistinct({ plantId: delegationPlants.plantId })
              .from(delegationPlants)
              .innerJoin(
                careDelegations,
                eq(delegationPlants.delegationId, careDelegations.id)
              )
              .where(
                and(
                  inArray(delegationPlants.plantId, [...request.plantIds]),
                  inArray(careDelegations.status, OPEN_STATUSES),
                  lt(
                    careDelegations.startDate,
                    DateTime.toDateUtc(request.end)
                  ),
                  gt(careDelegations.endDate, DateTime.toDateUtc(request.start))
                )
              ),
            Array.map((row) => row.plantId)
          )

    const lockForOpening = (request: OpenRequest) =>
      Effect.gen(function* () {
        yield* lockUsers([request.by, request.caretakerId]).pipe(
          Effect.provideService(SqlClient.SqlClient, client)
        )
        const parties = yield* partiesHeldAgainstDeletion([
          request.by,
          request.caretakerId,
        ])
        const requested = yield* plantsHeldAgainstDeletion(request.plantIds)
        const membership = yield* canopies.findMembershipByUser(request.by)
        const overlapping = yield* plantsWithAnOpenDelegationDuring(request)
        return Option.map(
          Option.fromNullishOr(parties.get(request.by)),
          (owner): OpenFacts => ({
            owner,
            caretaker: Option.fromNullishOr(parties.get(request.caretakerId)),
            plants: requested,
            canopyOfCaller: Option.map(
              Option.fromNullishOr(membership),
              (member) => member.canopyId
            ),
            overlapping,
          })
        )
      })

    const lockDelegation = (delegationId: string) =>
      Effect.gen(function* () {
        const rows = yield* lockRowsNamed(
          'Delegation',
          'update',
          [delegationId],
          db
            .select({
              id: careDelegations.id,
              ownerId: careDelegations.ownerId,
              caretakerId: careDelegations.caretakerId,
              status: careDelegations.status,
              startDate: careDelegations.startDate,
              endDate: careDelegations.endDate,
            })
            .from(careDelegations)
            .where(eq(careDelegations.id, delegationId))
        )
        const delegated = yield* db
          .select({ id: plants.id, diedAt: plants.diedAt })
          .from(delegationPlants)
          .innerJoin(plants, eq(delegationPlants.plantId, plants.id))
          .where(eq(delegationPlants.delegationId, delegationId))
          .orderBy(asc(plants.id))
        const parties = yield* Option.match(Array.head(rows), {
          onNone: () => Effect.succeed([]),
          onSome: (row) =>
            db
              .select(partyColumns)
              .from(users)
              .where(inArray(users.id, [row.ownerId, row.caretakerId])),
        })
        const partyOf = (userId: string) =>
          Option.map(
            Array.findFirst(parties, (party) => party.id === userId),
            toParty
          )
        return pipe(
          Array.head(rows),
          Option.flatMap((row) =>
            Option.map(
              Option.all({
                owner: partyOf(row.ownerId),
                caretaker: partyOf(row.caretakerId),
              }),
              ({ owner, caretaker }) =>
                DELEGATION_IN[row.status]({
                  id: row.id,
                  owner,
                  caretaker,
                  start: DateTime.fromDateUnsafe(row.startDate),
                  end: DateTime.fromDateUnsafe(row.endDate),
                  plants: Array.map(delegated, (plant) => ({
                    id: plant.id,
                    living: plant.diedAt === null,
                  })),
                })
            )
          )
        )
      })

    const dueDelegations = (edge: Edge, now: DateTime.Utc) =>
      Effect.map(
        db
          .select({
            id: careDelegations.id,
            picked: DUE_AT[edge].passed,
            timezone: users.timezone,
          })
          .from(careDelegations)
          .innerJoin(users, eq(careDelegations.ownerId, users.id))
          .where(
            and(
              inArray(careDelegations.status, DUE_AT[edge].statuses),
              lte(DUE_AT[edge].passed, latestDayBegunAnywhere(now))
            )
          )
          .orderBy(asc(careDelegations.id)),
        idsWhoseDayHasBegun(now)
      )

    const accountHeld = (userId: string) =>
      Effect.map(
        lockRowsNamed(
          'Account',
          'no key update',
          [userId],
          db
            .select({
              id: users.id,
              status: users.status,
              timezone: users.timezone,
              vacationStatus: users.vacationStatus,
              vacationStart: users.vacationStart,
              vacationEnd: users.vacationEnd,
            })
            .from(users)
            .where(eq(users.id, userId))
        ),
        Array.head
      )

    const lockVacation = (userId: string, now: DateTime.Utc) =>
      Effect.map(
        accountHeld(userId),
        Option.flatMap((account) => heldVacationOf(account, now))
      )

    const partyTo = (userId: string) =>
      or(
        eq(careDelegations.ownerId, userId),
        eq(careDelegations.caretakerId, userId)
      )

    const delegationsHeld = (where: SQL | undefined) =>
      Effect.map(
        lockRows(
          'Delegation',
          'update',
          db
            .select({ id: careDelegations.id })
            .from(careDelegations)
            .where(where)
        ),
        Array.map((row) => row.id)
      )

    const holdForDeletion = (userId: string) =>
      Effect.asVoid(
        Effect.andThen(delegationsHeld(partyTo(userId)), accountHeld(userId))
      )

    const lockForRelease = (userId: string, now: DateTime.Utc) =>
      Effect.gen(function* () {
        const open = yield* db
          .select({ id: careDelegations.id })
          .from(careDelegations)
          .where(
            and(partyTo(userId), inArray(careDelegations.status, OPEN_STATUSES))
          )
          .orderBy(asc(careDelegations.id))
        const openDelegations = yield* Effect.forEach(open, (row) =>
          lockDelegation(row.id)
        )
        const account = yield* accountHeld(userId)
        return {
          openDelegations: Array.getSomes(openDelegations),
          vacation: Option.map(account, (row) => vacationLeftOn(row, now)),
        }
      })

    const dueVacations = (edge: Edge, now: DateTime.Utc) =>
      Effect.map(
        db
          .select({
            id: users.id,
            picked: VACATION_DUE_AT[edge].passed,
            timezone: users.timezone,
          })
          .from(users)
          .where(
            and(
              eq(users.vacationStatus, VACATION_DUE_AT[edge].status),
              lte(VACATION_DUE_AT[edge].passed, latestDayBegunAnywhere(now)),
              isReachableUser()
            )
          )
          .orderBy(asc(users.id)),
        idsWhoseDayHasBegun(now)
      )

    const livingPlantsNobodyReachableTends = (ownerId: string) =>
      Effect.map(
        db
          .select({ id: plants.id })
          .from(plants)
          .where(
            and(
              eq(plants.userId, ownerId),
              isLivingPlant(),
              notExists(
                db
                  .select({ tended: sql`1` })
                  .from(delegationPlants)
                  .innerJoin(
                    careDelegations,
                    eq(delegationPlants.delegationId, careDelegations.id)
                  )
                  .where(
                    and(eq(delegationPlants.plantId, plants.id), tending())
                  )
              )
            )
          )
          .orderBy(asc(plants.id)),
        Array.map((row) => row.id)
      )

    const write: (write: AbsenceWrite) => Effect.Effect<void, SqlError> =
      Match.type<AbsenceWrite>().pipe(
        Match.tagsExhaustive({
          OpenDelegation: (w) =>
            Effect.gen(function* () {
              yield* db.insert(careDelegations).values({
                id: w.id,
                ownerId: w.ownerId,
                caretakerId: w.caretakerId,
                startDate: DateTime.toDateUtc(w.start),
                endDate: DateTime.toDateUtc(w.end),
                message: Option.getOrNull(w.message),
              })
              yield* db.insert(delegationPlants).values(
                Array.map(w.plantIds, (plantId) => ({
                  delegationId: w.id,
                  plantId,
                }))
              )
            }),
          MoveDelegation: (w) =>
            Effect.flatMap(
              transitionDecided(db, 'Delegation', w.id, {
                from: statusOf(w.from),
                to: statusOf(w.to),
                also: stampOf(w.to, w.at),
              }),
              Transition.$match({
                Moved: () => Effect.void,
                LostRace: () => expectWritten(careDelegations, w)([]),
              })
            ),
          MoveDueDaysAfterAbsence: (w) =>
            Effect.flatMap(
              livingPlantsNobodyReachableTends(w.userId),
              (plantIds) =>
                care.moveDueDays({
                  reason: 'vacation',
                  moves: Array.flatMap(plantIds, (plantId) =>
                    Array.map(CARE_TYPES, (careType) => ({
                      plantId,
                      careType,
                      move: DueMove.AfterAbsence({
                        since: w.since,
                        endedAt: w.endedAt,
                        days: w.days,
                      }),
                    }))
                  ),
                })
            ),
          SetVacation: (w) => {
            const { vacationStatus, ...dates } = vacationColumnsOf(w.next)
            return Effect.flatMap(
              transitionDecided(db, 'Vacation', w.userId, {
                from: w.expected.status,
                to: vacationStatus,
                also: { ...dates, updatedAt: nowAsDate() },
                where: and(
                  storedAt(users.vacationStart, w.expected.start),
                  storedAt(users.vacationEnd, w.expected.end)
                ),
              }),
              Transition.$match({
                Moved: () => Effect.void,
                LostRace: () => expectWritten(users, w)([]),
              })
            )
          },
          SweepMuted: (w) =>
            notifications.deletePendingByUserIdAndTypes(
              w.userId,
              exceptReminders(VACATION_MUTED_TOPICS)
            ),
        })
      )

    return AbsenceStore.of({
      lockForOpening: (request) =>
        lockForOpening(request).pipe(
          Effect.withSpan('AbsenceStore.lockForOpening')
        ),
      lockDelegation: (delegationId) =>
        lockDelegation(delegationId).pipe(
          Effect.withSpan('AbsenceStore.lockDelegation')
        ),
      dueDelegations: (edge, now) =>
        dueDelegations(edge, now).pipe(
          Effect.withSpan('AbsenceStore.dueDelegations')
        ),
      lockVacation: (userId, now) =>
        lockVacation(userId, now).pipe(
          Effect.withSpan('AbsenceStore.lockVacation')
        ),
      dueVacations: (edge, now) =>
        dueVacations(edge, now).pipe(
          Effect.withSpan('AbsenceStore.dueVacations')
        ),
      holdForDeletion: (userId) =>
        holdForDeletion(userId).pipe(
          Effect.withSpan('AbsenceStore.holdForDeletion')
        ),
      lockForRelease: (userId, now) =>
        lockForRelease(userId, now).pipe(
          Effect.withSpan('AbsenceStore.lockForRelease')
        ),
      apply: (writes) =>
        Effect.forEach(writes, write, { discard: true }).pipe(
          Effect.withSpan('AbsenceStore.apply')
        ),
    })
  })
)
