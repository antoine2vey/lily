import { pinAccounts } from '@lily/api/kernel/locks'
import type { Transaction } from '@lily/api/kernel/transact'
import {
  transitionEach,
  transitionEachEither,
} from '@lily/api/kernel/transition'
import {
  lockedInIdOrder,
  lockedInIdOrderWithPlant,
  mapToNotification,
  type NotificationRow,
} from '@lily/api/repositories/helpers/notification-row'
import * as PgDrizzle from '@lily/db/effect-drizzle'
import { notifications, plants, users } from '@lily/db/schema'
import { nowAsDate } from '@lily/shared'
import type { NotificationStatus } from '@lily/shared/notification'
import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  type SQL,
  sql,
} from 'drizzle-orm'
import { Array, Context, Effect, Layer, Option } from 'effect'
import type { SqlError } from 'effect/sql/SqlError'

export interface DeferredNotification {
  readonly id: string
  readonly until: Date
}

export interface FailedAttempt {
  readonly id: string
  readonly status: Extract<NotificationStatus, 'pending' | 'failed'>
  readonly retryCount: number
}

/** One dequeue of a queue message: the message, and the claim of this dequeue. */
export interface DeliveryAttempt {
  readonly messageId: string
  readonly claim: string
}

export interface SentNotification {
  readonly id: string
  readonly title: string
  readonly body: string
}

/**
 * Delivery's moves of a notification: the claims of the scheduler and the
 * worker, each status they reach, and the drop of a row that must not be
 * sent.
 */
export class NotificationDelivery extends Context.Service<
  NotificationDelivery,
  {
    readonly findByIds: (
      ids: ReadonlyArray<string>
    ) => Effect.Effect<ReadonlyArray<NotificationRow>, SqlError>
    readonly claimPendingToSchedule: (
      limit: number
    ) => Effect.Effect<NotificationRow[], SqlError>
    readonly releaseUnclaimed: (
      ids: ReadonlyArray<string>
    ) => Effect.Effect<void, SqlError, Transaction>
    readonly deferUntil: (
      rows: ReadonlyArray<DeferredNotification>,
      heldBy: Option.Option<string>
    ) => Effect.Effect<void, SqlError, Transaction>
    /**
     * Gives the queued rows no message holds, or this message holds, to this
     * dequeue of it. A redelivery takes the rows from the dequeue before it,
     * unless that one started its push. The dequeue that started a push
     * still holds its rows, so the discard of a message that died in its
     * push can fail them.
     *
     * Like every write here that names its rows, it holds their accounts
     * first: see `holdingAccounts`.
     */
    readonly claimForDelivery: (
      ids: ReadonlyArray<string>,
      attempt: DeliveryAttempt
    ) => Effect.Effect<ReadonlyArray<string>, SqlError, Transaction>
    /**
     * Records that the push of the rows this dequeue still holds begins, and
     * returns them. Only those may be pushed. No dequeue can claim a row
     * after this, so a push that is never confirmed is not sent again.
     */
    readonly startPush: (
      ids: ReadonlyArray<string>,
      claim: string
    ) => Effect.Effect<ReadonlyArray<string>, SqlError, Transaction>
    /**
     * Fails the rows whose push an earlier dequeue of this message started
     * before `startedBefore` and never confirmed. A redelivery passes the
     * time of its own dequeue: the queue hands a message out again only once
     * the dequeue before it went quiet. A push that started later belongs
     * to a dequeue that may still be sending.
     */
    readonly failUnconfirmed: (
      ids: ReadonlyArray<string>,
      messageId: string,
      startedBefore: Date,
      error: string
    ) => Effect.Effect<ReadonlyArray<FailedAttempt>, SqlError>
    /**
     * A sweep of every account. Like `failAbandonedDeliveries`, it must be
     * the first write of its transaction: see `sweeping`.
     */
    readonly releaseUnclaimedOlderThan: (
      queuedBefore: Date
    ) => Effect.Effect<number, SqlError, Transaction>
    readonly failAbandonedDeliveries: (
      queuedBefore: Date,
      error: string
    ) => Effect.Effect<number, SqlError, Transaction>
    readonly retryLater: (
      ids: ReadonlyArray<string>,
      heldBy: string,
      retryAtAfterFailures: Array.NonEmptyReadonlyArray<Date>,
      error: string
    ) => Effect.Effect<ReadonlyArray<FailedAttempt>, SqlError>
    readonly deleteByIds: (
      ids: ReadonlyArray<string>
    ) => Effect.Effect<void, SqlError, Transaction>
    readonly markManyAsSent: (
      rows: ReadonlyArray<SentNotification>
    ) => Effect.Effect<void, SqlError, Transaction>
    readonly markManyAsFailed: (
      ids: readonly string[],
      error: string
    ) => Effect.Effect<void, SqlError, Transaction>
    readonly setQueuedContent: (
      ids: readonly string[],
      title: string,
      body: string
    ) => Effect.Effect<void, SqlError, Transaction>
  }
>()('NotificationDelivery') {}

export const NotificationDeliveryLive = Layer.effect(
  NotificationDelivery,
  Effect.gen(function* () {
    const db = yield* PgDrizzle.PgDrizzle
    /**
     * The accounts whose delete takes the rows `selected` with it. A row
     * goes with its account and, on a plant of a user, with that user too:
     * a caretaker has reminders on the plants of the owner they tend for.
     */
    const accountsDeletedWith = (selected: SQL | undefined) =>
      db
        .select({ id: notifications.userId })
        .from(notifications)
        .where(selected)
        .union(
          db
            .select({ id: sql<string>`${plants.userId}` })
            .from(notifications)
            .innerJoin(plants, eq(plants.id, notifications.plantId))
            .where(and(selected, isNotNull(plants.userId)))
        )
    /**
     * Reads `FOR KEY SHARE` each account whose delete takes one of the rows,
     * before a write locks the rows. A purge holds its account while its
     * cascade deletes the rows in the order they were written, plant by
     * plant, and a write here locks them in id order or in the order of its
     * plan, so the two would deadlock on a message of several rows. Under
     * the hold the delete of the account waits for the write, or the write
     * waits for that delete and finds no row.
     */
    const holdingAccounts = (ids: ReadonlyArray<string>) =>
      pinAccounts(
        db
          .select({ id: users.id })
          .from(users)
          .where(
            inArray(
              users.id,
              accountsDeletedWith(inArray(notifications.id, [...ids]))
            )
          )
      )
    /**
     * Moves the queued rows `stale` selects, of any account, and counts
     * them. It reads the accounts those rows are deleted with, with no lock,
     * holds them like `holdingAccounts`, then locks the rows that are still
     * stale and are deleted with those accounts only. A row that turns
     * stale in between, of another account or on a plant of another, waits
     * for the next sweep. The hold can wait for a purge, so the
     * transaction must hold no notification row before it: the purge of
     * another account may be waiting for that row.
     *
     * The accounts go to Postgres as one array. A list of parameters stops
     * at 65,535, and the backlog of an outage can name more accounts.
     */
    const sweeping = Effect.fnUntraced(function* (
      stale: SQL | undefined,
      to: Extract<NotificationStatus, 'pending' | 'failed'>,
      also: Partial<typeof notifications.$inferInsert>
    ) {
      const deletedWith = yield* accountsDeletedWith(stale)
      if (Array.isReadonlyArrayEmpty(deletedWith)) return 0
      const accounts = sql.param(
        Array.map(deletedWith, (account) => account.id)
      )
      const among = (
        account:
          | typeof users.id
          | typeof notifications.userId
          | typeof plants.userId
      ) => sql`${account} = ANY(${accounts}::uuid[])`
      yield* pinAccounts(
        db.select({ id: users.id }).from(users).where(among(users.id))
      )
      // Stated as what is held, not as what is not: Postgres misjudges
      // `<> ALL` of a long list and plans a nested loop over every plant.
      const locked = yield* lockedInIdOrderWithPlant(
        db,
        and(
          stale,
          among(notifications.userId),
          or(isNull(plants.userId), among(plants.userId))
        )
      )
      const rows = yield* transitionEach(db, 'Notification', {
        from: ['queued'],
        to,
        also,
        where: inArray(notifications.id, locked),
      })
      return Array.length(rows)
    })
    return NotificationDelivery.of({
      findByIds: Effect.fn('NotificationDelivery.findByIds')(function* (
        ids: ReadonlyArray<string>
      ) {
        if (Array.isReadonlyArrayEmpty(ids)) return []
        const rows = yield* db
          .select()
          .from(notifications)
          .where(inArray(notifications.id, [...ids]))
        return Array.map(rows, mapToNotification)
      }),

      claimPendingToSchedule: Effect.fn(
        'NotificationDelivery.claimPendingToSchedule'
      )(function* (limit: number) {
        const now = nowAsDate()
        const due = db
          .select({ id: notifications.id })
          .from(notifications)
          .where(
            and(
              eq(notifications.status, 'pending'),
              lte(notifications.scheduledAt, now)
            )
          )
          .orderBy(notifications.scheduledAt)
          .limit(limit)
          .for('update', { skipLocked: true })
        const rows = yield* transitionEach(db, 'Notification', {
          from: ['pending'],
          to: 'queued',
          also: { queuedAt: now },
          where: inArray(notifications.id, due),
        })
        return Array.map(rows, mapToNotification)
      }),

      releaseUnclaimed: Effect.fn('NotificationDelivery.releaseUnclaimed')(
        function* (ids: ReadonlyArray<string>) {
          if (ids.length === 0) return
          yield* holdingAccounts(ids)
          yield* transitionEach(db, 'Notification', {
            from: ['queued'],
            to: 'pending',
            also: { queuedAt: null },
            where: and(
              inArray(notifications.id, [...ids]),
              isNull(notifications.deliveryMessageId)
            ),
          })
        }
      ),

      deferUntil: Effect.fn('NotificationDelivery.deferUntil')(function* (
        rows: ReadonlyArray<DeferredNotification>,
        heldBy: Option.Option<string>
      ) {
        if (Array.isReadonlyArrayEmpty(rows)) return
        const ids = Array.map(rows, (row) => row.id)
        yield* holdingAccounts(ids)
        const scheduledAt = sql`CASE ${notifications.id} ${sql.join(
          Array.map(
            rows,
            (row) =>
              sql`WHEN ${row.id} THEN ${row.until.toISOString()}::timestamptz`
          ),
          sql` `
        )} END`
        yield* transitionEach(db, 'Notification', {
          from: ['queued'],
          to: 'pending',
          also: {
            queuedAt: null,
            deliveryMessageId: null,
            deliveryClaim: null,
            scheduledAt,
          },
          where: and(
            inArray(notifications.id, ids),
            Option.match(heldBy, {
              onNone: () => isNull(notifications.deliveryMessageId),
              onSome: (claim) => eq(notifications.deliveryClaim, claim),
            })
          ),
        })
      }),

      claimForDelivery: Effect.fn('NotificationDelivery.claimForDelivery')(
        function* (ids: ReadonlyArray<string>, attempt: DeliveryAttempt) {
          if (ids.length === 0) return []
          yield* holdingAccounts(ids)
          const locked = yield* lockedInIdOrder(
            db,
            and(
              inArray(notifications.id, [...ids]),
              eq(notifications.status, 'queued'),
              or(
                isNull(notifications.pushStartedAt),
                eq(notifications.deliveryClaim, attempt.claim)
              ),
              or(
                isNull(notifications.deliveryMessageId),
                eq(notifications.deliveryMessageId, attempt.messageId)
              )
            )
          )
          const rows = yield* db
            .update(notifications)
            .set({
              deliveryMessageId: attempt.messageId,
              deliveryClaim: attempt.claim,
            })
            .where(inArray(notifications.id, locked))
            .returning({ id: notifications.id })
          return Array.map(rows, (row) => row.id)
        }
      ),

      startPush: Effect.fn('NotificationDelivery.startPush')(function* (
        ids: ReadonlyArray<string>,
        claim: string
      ) {
        if (ids.length === 0) return []
        yield* holdingAccounts(ids)
        const locked = yield* lockedInIdOrder(
          db,
          and(
            inArray(notifications.id, [...ids]),
            eq(notifications.status, 'queued'),
            eq(notifications.deliveryClaim, claim),
            isNull(notifications.pushStartedAt)
          )
        )
        const rows = yield* db
          .update(notifications)
          .set({ pushStartedAt: nowAsDate() })
          .where(inArray(notifications.id, locked))
          .returning({ id: notifications.id })
        return Array.map(rows, (row) => row.id)
      }),

      failUnconfirmed: Effect.fn('NotificationDelivery.failUnconfirmed')(
        function* (
          ids: ReadonlyArray<string>,
          messageId: string,
          startedBefore: Date,
          error: string
        ) {
          if (ids.length === 0) return []
          const locked = yield* lockedInIdOrder(
            db,
            and(
              inArray(notifications.id, [...ids]),
              eq(notifications.status, 'queued'),
              eq(notifications.deliveryMessageId, messageId),
              lt(notifications.pushStartedAt, startedBefore)
            )
          )
          const rows = yield* transitionEach(db, 'Notification', {
            from: ['queued'],
            to: 'failed',
            also: { lastError: error },
            where: inArray(notifications.id, locked),
          })
          return Array.map(
            rows,
            (row): FailedAttempt => ({
              id: row.id,
              status: 'failed',
              retryCount: row.retryCount,
            })
          )
        }
      ),

      releaseUnclaimedOlderThan: Effect.fn(
        'NotificationDelivery.releaseUnclaimedOlderThan'
      )((queuedBefore: Date) =>
        sweeping(
          and(
            eq(notifications.status, 'queued'),
            isNull(notifications.deliveryMessageId),
            lt(notifications.queuedAt, queuedBefore)
          ),
          'pending',
          { queuedAt: null }
        )
      ),

      failAbandonedDeliveries: Effect.fn(
        'NotificationDelivery.failAbandonedDeliveries'
      )((queuedBefore: Date, error: string) =>
        sweeping(
          and(
            eq(notifications.status, 'queued'),
            or(
              isNull(notifications.queuedAt),
              and(
                isNotNull(notifications.deliveryMessageId),
                lt(notifications.queuedAt, queuedBefore)
              )
            )
          ),
          'failed',
          { lastError: error }
        )
      ),

      retryLater: Effect.fn('NotificationDelivery.retryLater')(function* (
        ids: ReadonlyArray<string>,
        heldBy: string,
        retryAtAfterFailures: Array.NonEmptyReadonlyArray<Date>,
        error: string
      ) {
        if (Array.isReadonlyArrayEmpty(ids)) return []
        const retries = sql`${notifications.retryCount} < ${retryAtAfterFailures.length}`
        const whenRetried = (value: SQL, otherwise: SQL) =>
          sql`CASE WHEN ${retries} THEN ${value} ELSE ${otherwise} END`
        const locked = yield* lockedInIdOrder(
          db,
          and(
            inArray(notifications.id, [...ids]),
            eq(notifications.status, 'queued'),
            eq(notifications.deliveryClaim, heldBy)
          )
        )
        const rows = yield* transitionEachEither(db, 'Notification', {
          from: ['queued'],
          when: retries,
          to: 'pending',
          otherwise: 'failed',
          also: {
            retryCount: sql`${notifications.retryCount} + 1`,
            lastError: error,
            scheduledAt: sql`CASE ${notifications.retryCount} ${sql.join(
              Array.map(
                retryAtAfterFailures,
                (at, attempt) =>
                  sql`WHEN ${attempt} THEN ${at.toISOString()}::timestamptz`
              ),
              sql` `
            )} ELSE ${notifications.scheduledAt} END`,
            queuedAt: whenRetried(sql`NULL`, sql`${notifications.queuedAt}`),
            deliveryMessageId: whenRetried(
              sql`NULL`,
              sql`${notifications.deliveryMessageId}`
            ),
            deliveryClaim: whenRetried(
              sql`NULL`,
              sql`${notifications.deliveryClaim}`
            ),
            pushStartedAt: whenRetried(
              sql`NULL`,
              sql`${notifications.pushStartedAt}`
            ),
          },
          where: inArray(notifications.id, locked),
        })
        return Array.map(
          rows,
          (row): FailedAttempt => ({
            id: row.id,
            status: row.status === 'failed' ? 'failed' : 'pending',
            retryCount: row.retryCount,
          })
        )
      }),

      deleteByIds: Effect.fn('NotificationDelivery.deleteByIds')(function* (
        ids: ReadonlyArray<string>
      ) {
        if (ids.length === 0) return
        yield* holdingAccounts(ids)
        yield* db
          .delete(notifications)
          .where(inArray(notifications.id, [...ids]))
      }),

      markManyAsSent: Effect.fn('NotificationDelivery.markManyAsSent')(
        function* (rows: ReadonlyArray<SentNotification>) {
          if (Array.isReadonlyArrayEmpty(rows)) return
          const ids = Array.map(rows, (row) => row.id)
          yield* holdingAccounts(ids)
          const byId = (column: (row: SentNotification) => string) =>
            sql<string>`CASE ${notifications.id} ${sql.join(
              Array.map(rows, (row) => sql`WHEN ${row.id} THEN ${column(row)}`),
              sql` `
            )} END`
          yield* transitionEach(db, 'Notification', {
            from: ['queued'],
            to: 'sent',
            also: {
              sentAt: nowAsDate(),
              title: byId((row) => row.title),
              body: byId((row) => row.body),
            },
            where: inArray(notifications.id, ids),
          })
        }
      ),

      markManyAsFailed: Effect.fn('NotificationDelivery.markManyAsFailed')(
        function* (ids: readonly string[], error: string) {
          if (ids.length === 0) return
          yield* holdingAccounts(ids)
          yield* transitionEach(db, 'Notification', {
            from: ['queued'],
            to: 'failed',
            also: { lastError: error },
            where: inArray(notifications.id, [...ids]),
          })
        }
      ),

      setQueuedContent: Effect.fn('NotificationDelivery.setQueuedContent')(
        function* (ids: readonly string[], title: string, body: string) {
          if (ids.length === 0) return
          yield* holdingAccounts(ids)
          yield* db
            .update(notifications)
            .set({ title, body })
            .where(
              and(
                inArray(notifications.id, [...ids]),
                eq(notifications.status, 'queued')
              )
            )
        }
      ),
    })
  })
)
