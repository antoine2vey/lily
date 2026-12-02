import { CareReads, DueScope, DueWindow } from '@lily/api/contexts/care'
import { Reminders } from '@lily/api/contexts/reminders'
import type { NotificationRow } from '@lily/api/repositories/helpers/notification-row'
import { resolveTimezone } from '@lily/api/services/helpers/resolve-timezone'
import {
  adjustForDoNotDisturb,
  decodeDndBounds,
  isInDoNotDisturbWindow,
} from '@lily/api/services/notifications/timezone-scheduler'
import type { users } from '@lily/db/schema'
import {
  CARE_TYPES,
  type CareDay,
  type CareType,
  isOnVacation,
  PickedDays,
  type PlantOwner,
  startOfMonthOf,
  TOPIC_CATEGORY,
} from '@lily/shared'
import { Array, Data, DateTime, Effect, Option, pipe } from 'effect'

const MIN_DEFERRAL = '5 minutes'

const DAYS_A_RECIPIENT_CAN_BE_AHEAD = 1

export type GateRow = Pick<
  NotificationRow,
  'id' | 'type' | 'userId' | 'plantId' | 'occasionDay' | 'createdAt'
>

export type RecipientSettings = Pick<
  typeof users.$inferSelect,
  | 'id'
  | 'status'
  | 'careReminders'
  | 'tips'
  | 'doNotDisturb'
  | 'doNotDisturbStart'
  | 'doNotDisturbEnd'
  | 'timezone'
  | 'vacationStatus'
  | 'vacationStart'
  | 'vacationEnd'
>

export type GateRecipient = Pick<
  RecipientSettings,
  | 'id'
  | 'status'
  | 'careReminders'
  | 'tips'
  | 'timezone'
  | 'vacationStatus'
  | 'vacationStart'
  | 'vacationEnd'
> & {
  readonly dndEnd: Option.Option<Date>
}

export interface PlantFacts {
  readonly diedAt: Date | null
  readonly recipients: ReadonlyArray<string>
  readonly hasOverdueCare: boolean
  /** The cares due within a day, overdue ones included, with their due day. */
  readonly nearlyDue: ReadonlyArray<{
    readonly careType: CareType
    readonly dueDay: CareDay
  }>
}

export type DropReason =
  | 'pending-deletion'
  | 'suspended'
  | 'banned'
  | 'plant-gone'
  | 'not-recipient'
  | 'no-longer-overdue'
  | 'no-longer-due'
  | 'superseded'
  | 'usage-month-closed'
  | 'care-reminders-off'
  | 'tips-off'

export type DeferReason = 'vacation' | 'dnd'

export type Decision = Data.TaggedEnum<{
  Send: Record<never, never>
  Drop: { readonly reason: DropReason }
  Defer: { readonly reason: DeferReason; readonly until: Date }
}>

export const Decision = Data.taggedEnum<Decision>()

export const DROP_MESSAGE: Record<DropReason, string> = {
  'pending-deletion': 'Dropping notification - user pending deletion',
  suspended: 'Dropping notification - user suspended',
  banned: 'Dropping notification - user banned',
  'plant-gone': 'Dropping notification - plant dead or missing',
  'not-recipient': 'Dropping care reminder - user no longer the recipient',
  'no-longer-overdue': 'Dropping overdue reminder - plant no longer overdue',
  'no-longer-due': 'Dropping care reminder - care no longer due',
  superseded: 'Dropping care reminder - the care has a newer due day',
  'usage-month-closed':
    'Dropping approaching-limit notice - its usage month has closed',
  'care-reminders-off': 'Dropping care reminder - user disabled',
  'tips-off': 'Dropping engagement notification - user disabled tips',
}

export const DEFER_MESSAGE: Record<DeferReason, string> = {
  vacation: 'Deferring notification - user on vacation',
  dnd: 'Deferring notification - user in DND',
}

const remindedCare = (type: GateRow['type']): Option.Option<CareType> =>
  Array.findFirst(CARE_TYPES, (careType) => `${careType}_reminder` === type)

const plantRule = (
  row: GateRow,
  plants: ReadonlyMap<string, PlantFacts>
): Option.Option<DropReason> =>
  Option.flatMap(Option.fromNullishOr(row.plantId), (plantId) =>
    pipe(
      Option.fromNullishOr(plants.get(plantId)),
      Option.filter((plant) => plant.diedAt === null),
      Option.match({
        onNone: () => Option.some<DropReason>('plant-gone'),
        onSome: (plant) => {
          if (
            TOPIC_CATEGORY[row.type] === 'care' &&
            !Array.contains(plant.recipients, row.userId)
          ) {
            return Option.some<DropReason>('not-recipient')
          }
          if (row.type === 'overdue_reminder' && !plant.hasOverdueCare) {
            return Option.some<DropReason>('no-longer-overdue')
          }
          return Option.flatMap(remindedCare(row.type), (careType) =>
            pipe(
              Array.findFirst(
                plant.nearlyDue,
                (care) => care.careType === careType
              ),
              Option.match({
                onNone: () => Option.some<DropReason>('no-longer-due'),
                onSome: ({ dueDay }) =>
                  pipe(
                    Option.fromNullishOr(row.occasionDay),
                    Option.filter((occasion) => occasion !== dueDay),
                    Option.map((): DropReason => 'superseded')
                  ),
              })
            )
          )
        },
      })
    )
  )

// The notice quotes the count of the usage month it was recorded in.
const usageMonthRule = (row: GateRow, now: Date): Option.Option<DropReason> =>
  row.type === 'approaching_limit' &&
  startOfMonthOf(row.createdAt).getTime() !== startOfMonthOf(now).getTime()
    ? Option.some('usage-month-closed')
    : Option.none()

const LOCKED: Record<GateRecipient['status'], Option.Option<DropReason>> = {
  active: Option.none(),
  suspended: Option.some('suspended'),
  banned: Option.some('banned'),
  pending_deletion: Option.some('pending-deletion'),
}

const preferenceRule = (
  row: GateRow,
  user: GateRecipient
): Option.Option<DropReason> => {
  const locked = LOCKED[user.status]
  if (Option.isSome(locked)) return locked
  const category = TOPIC_CATEGORY[row.type]
  if (category === 'care' && !user.careReminders) {
    return Option.some('care-reminders-off')
  }
  if (category === 'engagement' && !user.tips) return Option.some('tips-off')
  return Option.none()
}

const deferRule = (
  row: GateRow,
  user: GateRecipient,
  now: Date
): Option.Option<{ readonly reason: DeferReason; readonly until: Date }> => {
  if (TOPIC_CATEGORY[row.type] !== 'social' && isOnVacation(user, now)) {
    return Option.some({
      reason: 'vacation',
      until: pipe(
        Option.fromNullishOr(user.vacationEnd),
        Option.map((end) =>
          DateTime.toDateUtc(
            PickedDays.startOf(
              DateTime.makeUnsafe(end),
              resolveTimezone(user.timezone)
            )
          )
        ),
        Option.getOrElse(() => now)
      ),
    })
  }
  return Option.map(user.dndEnd, (until) => ({ reason: 'dnd', until }))
}

const atLeastMinDeferral = (until: Date, now: Date) =>
  DateTime.toDateUtc(
    DateTime.max(
      DateTime.makeUnsafe(until),
      DateTime.addDuration(DateTime.makeUnsafe(now), MIN_DEFERRAL)
    )
  )

export const decide = (
  row: GateRow,
  recipient: Option.Option<GateRecipient>,
  plants: ReadonlyMap<string, PlantFacts>,
  now: Date
): Decision => {
  const dropped = pipe(
    plantRule(row, plants),
    Option.orElse(() => usageMonthRule(row, now)),
    Option.orElse(() =>
      Option.flatMap(recipient, (user) => preferenceRule(row, user))
    )
  )
  if (Option.isSome(dropped)) return Decision.Drop({ reason: dropped.value })
  return pipe(
    Option.flatMap(recipient, (user) => deferRule(row, user, now)),
    Option.match({
      onNone: () => Decision.Send(),
      onSome: ({ reason, until }) =>
        Decision.Defer({ reason, until: atLeastMinDeferral(until, now) }),
    })
  )
}

// One DND decision per user, not per row: a user with a bad stored bound
// warns once per batch however many of their rows it holds.
const dndEnd = (
  user: RecipientSettings,
  now: Date
): Effect.Effect<Option.Option<Date>> =>
  Effect.gen(function* () {
    if (!user.doNotDisturb) return Option.none()
    const bounds = yield* decodeDndBounds(
      user.doNotDisturbStart,
      user.doNotDisturbEnd
    ).pipe(Effect.annotateLogs({ userId: user.id }))
    const timezone = resolveTimezone(user.timezone)
    if (!(yield* isInDoNotDisturbWindow(now, timezone, bounds))) {
      return Option.none()
    }
    return Option.some(yield* adjustForDoNotDisturb(now, timezone, bounds))
  })

export const loadRecipients = (
  users: ReadonlyArray<RecipientSettings>,
  now: Date
): Effect.Effect<ReadonlyMap<string, GateRecipient>> =>
  Effect.map(
    Effect.forEach(users, (user) =>
      Effect.map(dndEnd(user, now), (end): readonly [string, GateRecipient] => [
        user.id,
        { ...user, dndEnd: end },
      ])
    ),
    (entries) => new Map(entries)
  )

const PLANT_FACT_CONCURRENCY = 10

const ownerKeepsQueuedRowsWhileDelegated = (
  owner: PlantOwner
): ReadonlyArray<string> => (owner._tag === 'User' ? [owner.userId] : [])

export const loadPlantFacts = (
  plants: ReadonlyArray<{
    readonly id: string
    readonly diedAt: Date | null
    readonly owner: PlantOwner
  }>
) =>
  Effect.gen(function* () {
    if (Array.isReadonlyArrayEmpty(plants)) {
      return new Map<string, PlantFacts>()
    }
    const due = yield* Effect.flatMap(CareReads, (reads) =>
      reads.due({
        scope: DueScope.Plants({ plantIds: Array.map(plants, (p) => p.id) }),
        upTo: DueWindow.Ahead({ days: DAYS_A_RECIPIENT_CAN_BE_AHEAD }),
      })
    )
    const dueOf = (plantId: string) =>
      Array.filter(due, (care) => care.plant.id === plantId)
    const facts = yield* Effect.forEach(
      plants,
      (plant) =>
        Effect.map(
          plant.diedAt === null
            ? Effect.map(Reminders.audienceOf(plant), (recipients) =>
                Array.union(
                  recipients,
                  ownerKeepsQueuedRowsWhileDelegated(plant.owner)
                )
              )
            : Effect.succeed<ReadonlyArray<string>>([]),
          (recipients) =>
            [
              plant.id,
              {
                diedAt: plant.diedAt,
                recipients,
                hasOverdueCare: Array.some(
                  dueOf(plant.id),
                  (care) => care.status._tag === 'Overdue'
                ),
                nearlyDue: Array.map(
                  dueOf(plant.id),
                  ({ careType, dueDay }) => ({ careType, dueDay })
                ),
              },
            ] as const
        ),
      { concurrency: PLANT_FACT_CONCURRENCY }
    )
    return new Map<string, PlantFacts>(facts)
  })
