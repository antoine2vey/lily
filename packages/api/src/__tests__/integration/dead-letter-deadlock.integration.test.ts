import {
  DEADLOCKED_AND_RETRIED,
  DELIVERY_MOVES,
  deadLetterRaces,
  HELD_MOVES,
  MINUTE,
  PAUSE_KEYSPACE,
  RELEASES_AND_SWEEPS,
  readingByThePrimaryKey,
  SUITE,
  THIS_DEQUEUE,
} from '@lily/api/__tests__/integration/dead-letter-deadlock-cases'
import {
  deadlocks,
  sessionsWaitingForALock,
} from '@lily/api/__tests__/integration/lock-waits'
import { type Transaction, transactQuietly } from '@lily/api/kernel/transact'
import { DeadLetterRepository } from '@lily/api/repositories/dead-letter.repository'
import { NotificationDelivery } from '@lily/api/repositories/notification-delivery.repository'
import * as schema from '@lily/db/schema'
import { Rating } from '@lily/shared'
import { eq } from 'drizzle-orm'
import { Array, Effect, Exit, Option } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import type { SqlError } from 'effect/sql/SqlError'
import { describe, expect } from 'vitest'

describe.skipIf(!process.env.DATABASE_URL_TEST)(SUITE, () => {
  const {
    it,
    pool,
    db,
    runtime,
    endingOf,
    aUserWithADevice,
    aPlantOf,
    aQueuedPush,
    anIdStarting,
    consumedAll,
    consumed,
    consume,
    inTurn,
    raced,
    racedBehindARow,
    deleteWhileTheWorkerIsPaused,
    purge,
    remove,
    plantsLeft,
    recordedFor,
    aPlantRemovedBeforeItsMessageArrives,
    leftOf,
    notificationsOf,
  } = deadLetterRaces()

  it('purges the account while the worker is between failing a push for the last time and writing its dead letter', async () => {
    const userId = await aUserWithADevice()
    const id = await aQueuedPush(userId, { retryCount: 2 })

    const outcome = await deleteWhileTheWorkerIsPaused(
      userId,
      () => consume(`exhausted-${id}`, userId, id),
      purge(userId)
    )

    expect(outcome).toEqual({
      paused: 1,
      worker: 'Success',
      delete: 'Success',
      deadlocks: 0,
    })
    expect(await leftOf(userId)).toEqual({ accounts: 0, deadLetters: 0 })
  })

  it('purges the account while the worker is between failing an unconfirmed earlier push and writing its dead letter', async () => {
    const userId = await aUserWithADevice()
    const messageId = `redelivered-${crypto.randomUUID()}`
    const id = await aQueuedPush(userId, {
      deliveryMessageId: messageId,
      deliveryClaim: 'the-dequeue-before',
      pushStartedAt: new Date(Date.now() - MINUTE),
    })

    const outcome = await deleteWhileTheWorkerIsPaused(
      userId,
      () => consume(messageId, userId, id),
      purge(userId)
    )

    expect(outcome).toEqual({
      paused: 1,
      worker: 'Success',
      delete: 'Success',
      deadlocks: 0,
    })
    expect(await leftOf(userId)).toEqual({ accounts: 0, deadLetters: 0 })
  })

  it('removes the plant while the worker is between failing its push for the last time and writing its dead letter', async () => {
    const userId = await aUserWithADevice()
    const plantId = await aPlantOf(userId)
    const id = await aQueuedPush(userId, {
      type: 'plant_anniversary',
      plantId,
      retryCount: 2,
    })

    const outcome = await deleteWhileTheWorkerIsPaused(
      userId,
      () => consume(`exhausted-${id}`, userId, id, [plantId]),
      remove(userId, plantId)
    )

    expect(outcome).toEqual({
      paused: 1,
      worker: 'Success',
      delete: 'Success',
      deadlocks: 0,
    })
    expect(await plantsLeft(plantId)).toBe(0)
  })

  it('removes the plant while the worker is between failing its unconfirmed earlier push and writing its dead letter', async () => {
    const userId = await aUserWithADevice()
    const plantId = await aPlantOf(userId)
    const messageId = `redelivered-${crypto.randomUUID()}`
    const id = await aQueuedPush(userId, {
      type: 'plant_anniversary',
      plantId,
      deliveryMessageId: messageId,
      deliveryClaim: 'the-dequeue-before',
      pushStartedAt: new Date(Date.now() - MINUTE),
    })

    const outcome = await deleteWhileTheWorkerIsPaused(
      userId,
      () => consume(messageId, userId, id, [plantId]),
      remove(userId, plantId)
    )

    expect(outcome).toEqual({
      paused: 1,
      worker: 'Success',
      delete: 'Success',
      deadlocks: 0,
    })
    expect(await plantsLeft(plantId)).toBe(0)
  })

  it('purges the account while the worker settles an unconfirmed push of a plant the purge has not reached yet', async () => {
    const userId = await aUserWithADevice()
    const plantId = await aPlantOf(userId)
    const messageId = `redelivered-${crypto.randomUUID()}`
    const id = await aQueuedPush(userId, {
      type: 'plant_anniversary',
      plantId,
      deliveryMessageId: messageId,
      deliveryClaim: 'the-dequeue-before',
      pushStartedAt: new Date(Date.now() - MINUTE),
    })

    // The purge deletes the account, then this row, then the plant, so it
    // stops holding the account and not yet the plant.
    const outcome = await raced(
      `BEFORE DELETE ON notifications FOR EACH ROW WHEN (OLD.id = '${id}')`,
      purge(userId),
      () => consume(messageId, userId, id, [plantId])
    )

    expect(outcome).toEqual({
      paused: 1,
      first: 'Success',
      second: 'Success',
      deadlocks: 0,
    })
    expect(await leftOf(userId)).toEqual({ accounts: 0, deadLetters: 0 })
  })

  it('purges the account while the worker claims the two rows of a message, of which the purge has deleted one', async () => {
    const userId = await aUserWithADevice()
    // The cascade of the purge deletes in the order the rows were written,
    // and the claim locks in id order.
    const deletedFirst = await aQueuedPush(userId, { id: anIdStarting('f') })
    const claimedFirst = await aQueuedPush(userId, { id: anIdStarting('0') })

    const outcome = await raced(
      `BEFORE DELETE ON notifications FOR EACH ROW WHEN (OLD.id = '${deletedFirst}')`,
      purge(userId),
      () =>
        consumedAll(`claimed-${crypto.randomUUID()}`, userId, [
          claimedFirst,
          deletedFirst,
        ])
    )

    expect(outcome).toEqual({
      paused: 1,
      first: 'Success',
      second: { ending: 'Success', acked: 1 },
      deadlocks: 0,
    })
    expect(await leftOf(userId)).toEqual({ accounts: 0, deadLetters: 0 })
  })

  it('purges the account while a claim holds the first row of a message and waits for the next', async () => {
    const userId = await aUserWithADevice()
    // The purge deletes the last row, then waits for the first. The claim
    // holds the first, then waits for the last.
    const last = await aQueuedPush(userId, { id: anIdStarting('f') })
    const first = await aQueuedPush(userId, { id: anIdStarting('0') })
    const next = await aQueuedPush(userId, { id: anIdStarting('8') })

    const outcome = await racedBehindARow(
      next,
      () =>
        endingOf(
          transactQuietly(
            Effect.flatMap(NotificationDelivery, (delivery) =>
              delivery.claimForDelivery([first, next, last], {
                messageId: `claimed-${crypto.randomUUID()}`,
                claim: 'this-dequeue',
              })
            )
          )
        ),
      purge(userId)
    )

    expect(outcome).toEqual({
      paused: 1,
      first: 'Success',
      second: 'Success',
      deadlocks: 0,
    })
    expect(await leftOf(userId)).toEqual({ accounts: 0, deadLetters: 0 })
  })

  const startPush = (ids: ReadonlyArray<string>) => () =>
    endingOf(
      transactQuietly(
        Effect.flatMap(NotificationDelivery, (delivery) =>
          delivery.startPush(ids, THIS_DEQUEUE.deliveryClaim)
        )
      )
    )

  it('purges the account while the start of a push holds the first row of a message and waits for the next', async () => {
    const userId = await aUserWithADevice()
    // The purge deletes the last row, then waits for the first. The start
    // of the push holds the first, then waits for the last.
    const last = await aQueuedPush(userId, {
      id: anIdStarting('f'),
      ...THIS_DEQUEUE,
    })
    const first = await aQueuedPush(userId, {
      id: anIdStarting('0'),
      ...THIS_DEQUEUE,
    })
    const next = await aQueuedPush(userId, {
      id: anIdStarting('8'),
      ...THIS_DEQUEUE,
    })

    const outcome = await racedBehindARow(
      next,
      startPush([first, next, last]),
      purge(userId)
    )

    expect(outcome).toEqual({
      paused: 1,
      first: 'Success',
      second: 'Success',
      deadlocks: 0,
    })
    expect(await leftOf(userId)).toEqual({ accounts: 0, deadLetters: 0 })
  })

  it('purges the account while a push starts on the two rows of a message, of which the purge has deleted one', async () => {
    const userId = await aUserWithADevice()
    const deletedFirst = await aQueuedPush(userId, {
      id: anIdStarting('f'),
      ...THIS_DEQUEUE,
    })
    const startedFirst = await aQueuedPush(userId, {
      id: anIdStarting('0'),
      ...THIS_DEQUEUE,
    })

    const outcome = await raced(
      `BEFORE DELETE ON notifications FOR EACH ROW WHEN (OLD.id = '${deletedFirst}')`,
      purge(userId),
      startPush([startedFirst, deletedFirst])
    )

    expect(outcome).toEqual({
      paused: 1,
      first: 'Success',
      second: 'Success',
      deadlocks: 0,
    })
    expect(await leftOf(userId)).toEqual({ accounts: 0, deadLetters: 0 })
  })

  const WRITES = {
    deferUntil: (delivery, ids) =>
      delivery.deferUntil(
        Array.map(ids, (id) => ({ id, until: new Date() })),
        Option.some(THIS_DEQUEUE.deliveryClaim)
      ),
    markManyAsSent: (delivery, ids) =>
      delivery.markManyAsSent(
        Array.map(ids, (id) => ({ id, title: 'Tip', body: 'Rotate' }))
      ),
    markManyAsFailed: (delivery, ids) =>
      delivery.markManyAsFailed(ids, 'the push failed'),
    setQueuedContent: (delivery, ids) =>
      delivery.setQueuedContent(ids, 'Tip', 'Rotate'),
    deleteByIds: (delivery, ids) =>
      Effect.andThen(readingByThePrimaryKey, delivery.deleteByIds(ids)),
  } satisfies Record<
    string,
    (
      delivery: NotificationDelivery['Service'],
      ids: ReadonlyArray<string>
    ) => Effect.Effect<unknown, SqlError, Transaction | SqlClient.SqlClient>
  >

  const purgedWhileWriting = async (
    write: keyof typeof WRITES,
    schedule: { deletedFirst: Date; writtenFirst: Date }
  ) => {
    const userId = await aUserWithADevice()
    const deletedFirst = await aQueuedPush(userId, {
      id: anIdStarting('f'),
      scheduledAt: schedule.deletedFirst,
      ...THIS_DEQUEUE,
    })
    const writtenFirst = await aQueuedPush(userId, {
      id: anIdStarting('0'),
      scheduledAt: schedule.writtenFirst,
      ...THIS_DEQUEUE,
    })

    const outcome = await raced(
      `BEFORE DELETE ON notifications FOR EACH ROW WHEN (OLD.id = '${deletedFirst}')`,
      purge(userId),
      () =>
        endingOf(
          transactQuietly(
            Effect.flatMap(NotificationDelivery, (delivery) =>
              WRITES[write](delivery, [writtenFirst, deletedFirst])
            )
          )
        )
    )
    return { ...outcome, left: await leftOf(userId) }
  }

  const PURGED_AROUND_THE_WRITE = {
    paused: 1,
    first: 'Success',
    second: 'Success',
    deadlocks: 0,
    left: { accounts: 0, deadLetters: 0 },
  }

  // An update of queued rows reads them through the index on status and
  // schedule, so it locks the row scheduled first before the row the purge
  // deleted first.
  it.each([
    'deferUntil',
    'markManyAsSent',
    'markManyAsFailed',
    'setQueuedContent',
  ] as const)(
    'purges the account while %s writes the two rows of a message, of which the purge has deleted the one scheduled last',
    async (write) => {
      expect(
        await purgedWhileWriting(write, {
          deletedFirst: new Date(Date.now() - MINUTE),
          writtenFirst: new Date(Date.now() - 9 * MINUTE),
        })
      ).toEqual(PURGED_AROUND_THE_WRITE)
    }
  )

  it('purges the account while deleteByIds deletes the two rows of a message through the primary key, of which the purge has deleted one', async () => {
    const now = new Date()
    expect(
      await purgedWhileWriting('deleteByIds', {
        deletedFirst: now,
        writtenFirst: now,
      })
    ).toEqual(PURGED_AROUND_THE_WRITE)
  })

  const statusOf = async (id: string) => {
    const [row] = await db
      .select({ status: schema.notifications.status })
      .from(schema.notifications)
      .where(eq(schema.notifications.id, id))
    return row?.status
  }

  it.each(Object.entries(RELEASES_AND_SWEEPS))(
    'purges the account while %s moves its two stale rows, of which the purge has deleted the one scheduled last, and a stale row of another account',
    async (_name, { heldBy, leaves, move }) => {
      const userId = await aUserWithADevice()
      const deletedFirst = await aQueuedPush(userId, {
        id: anIdStarting('f'),
        scheduledAt: new Date(Date.now() - 3 * MINUTE),
        ...heldBy,
      })
      const movedFirst = await aQueuedPush(userId, {
        id: anIdStarting('0'),
        scheduledAt: new Date(Date.now() - 9 * MINUTE),
        ...heldBy,
      })
      const ofAnotherAccount = await aQueuedPush(await aUserWithADevice(), {
        id: anIdStarting('8'),
        ...heldBy,
      })

      const outcome = await raced(
        `BEFORE DELETE ON notifications FOR EACH ROW WHEN (OLD.id = '${deletedFirst}')`,
        purge(userId),
        () =>
          endingOf(
            transactQuietly(
              Effect.flatMap(NotificationDelivery, (delivery) =>
                move(delivery, [movedFirst, ofAnotherAccount, deletedFirst])
              )
            )
          )
      )

      expect({
        ...outcome,
        left: await leftOf(userId),
        ofAnotherAccount: await statusOf(ofAnotherAccount),
      }).toEqual({ ...PURGED_AROUND_THE_WRITE, ofAnotherAccount: leaves })
    }
  )

  it.each(Object.entries(RELEASES_AND_SWEEPS))(
    'purges the account while %s holds the first of its stale rows and waits for the next',
    async (_name, { heldBy, move }) => {
      const userId = await aUserWithADevice()
      // The purge deletes the last row, then waits for the first. The move
      // holds the first, then waits for the last.
      const last = await aQueuedPush(userId, {
        id: anIdStarting('f'),
        scheduledAt: new Date(Date.now() - 3 * MINUTE),
        ...heldBy,
      })
      const first = await aQueuedPush(userId, {
        id: anIdStarting('0'),
        scheduledAt: new Date(Date.now() - 9 * MINUTE),
        ...heldBy,
      })
      const next = await aQueuedPush(userId, {
        id: anIdStarting('8'),
        scheduledAt: new Date(Date.now() - 6 * MINUTE),
        ...heldBy,
      })

      const outcome = await racedBehindARow(
        next,
        () =>
          endingOf(
            transactQuietly(
              Effect.flatMap(NotificationDelivery, (delivery) =>
                move(delivery, [first, next, last])
              )
            )
          ),
        purge(userId)
      )

      expect({ ...outcome, left: await leftOf(userId) }).toEqual(
        PURGED_AROUND_THE_WRITE
      )
    }
  )

  const SWEEPS = {
    releaseUnclaimedOlderThan: {
      heldBy: {},
      leaves: 'pending',
      sweep: (delivery, staleBefore) =>
        delivery.releaseUnclaimedOlderThan(staleBefore),
    },
    failAbandonedDeliveries: {
      heldBy: THIS_DEQUEUE,
      leaves: 'failed',
      sweep: (delivery, staleBefore) =>
        delivery.failAbandonedDeliveries(staleBefore, 'delivery not confirmed'),
    },
  } satisfies Record<
    string,
    {
      heldBy: Partial<typeof THIS_DEQUEUE>
      leaves: 'pending' | 'failed'
      sweep: (
        delivery: NotificationDelivery['Service'],
        staleBefore: Date
      ) => Effect.Effect<number, SqlError, Transaction>
    }
  >

  /** Whether `running` ended before it locked the notification `id`. */
  const endedBeforeHolding = async (running: Promise<unknown>, id: string) => {
    const ended = new AbortController()
    void running.finally(() => ended.abort())
    for (const _ of Array.range(1, 200)) {
      if (ended.signal.aborted) return true
      const { rowCount } = await pool.query(
        'SELECT 1 FROM notifications WHERE id = $1 FOR UPDATE SKIP LOCKED',
        [id]
      )
      if (!rowCount) return false
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    return false
  }

  /**
   * Runs a sweep behind the account of the one row that is stale when it
   * reads, turns every other row stale while it waits, and then purges
   * `purged`. `seeded` gives the rows that turn stale: the purge deletes
   * the last of them, then `first`, and a sweep that locks them holds
   * `first`, then waits for `next`.
   */
  const sweptBehindAnAccount = async (
    { heldBy, sweep }: (typeof SWEEPS)[keyof typeof SWEEPS],
    seeded: (
      awaited: string
    ) => Promise<{ purged: string; first: string; next: string }>
  ) => {
    const staleBefore = new Date(Date.now() - 5 * MINUTE)
    const stale = {
      queuedAt: new Date(Date.now() - 10 * MINUTE),
      ...heldBy,
    }
    const swept = () =>
      runtime
        .runPromiseExit(
          transactQuietly(
            Effect.flatMap(NotificationDelivery, (delivery) =>
              sweep(delivery, staleBefore)
            )
          )
        )
        .then((exit) => (Exit.isSuccess(exit) ? exit.value : exit._tag))

    const awaited = await aUserWithADevice()
    const staleAtTheRead = await aQueuedPush(awaited, stale)
    const { purged, first, next } = await seeded(awaited)

    const before = await deadlocks(pool)
    const account = await pool.connect()
    const row = await pool.connect()
    try {
      await account.query('BEGIN')
      await account.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [
        awaited,
      ])

      const sweeping = swept()
      const sweepWaited = await sessionsWaitingForALock(pool, 1)
      await pool.query(
        'UPDATE notifications SET queued_at = $1 WHERE id <> $2',
        [stale.queuedAt, staleAtTheRead]
      )
      await row.query('BEGIN')
      await row.query('SELECT 1 FROM notifications WHERE id = $1 FOR UPDATE', [
        next,
      ])
      await account.query('COMMIT')
      const sweepEnded = await endedBeforeHolding(sweeping, first)

      const purging = purge(purged)()
      const ended = new AbortController()
      void purging.finally(() => ended.abort())
      await sessionsWaitingForALock(pool, sweepEnded ? 1 : 2, ended.signal)
      await row.query('COMMIT')

      return {
        swept,
        seen: {
          sweepWaited,
          moved: await sweeping,
          purge: await purging,
          deadlocks: (await deadlocks(pool)) - before,
          left: await leftOf(purged),
          staleAtTheRead: await statusOf(staleAtTheRead),
        },
      }
    } finally {
      await account.query('ROLLBACK').finally(() => account.release())
      await row.query('ROLLBACK').finally(() => row.release())
    }
  }

  it.each(Object.entries(SWEEPS))(
    'purges an account whose rows turn stale while %s waits for the account of another, and leaves those rows and a late row of a third account to the next sweep',
    async (_name, entry) => {
      const { heldBy, leaves } = entry
      const late = await aQueuedPush(await aUserWithADevice(), heldBy)

      const { swept, seen } = await sweptBehindAnAccount(entry, async () => {
        const purged = await aUserWithADevice()
        await aQueuedPush(purged, { id: anIdStarting('f'), ...heldBy })
        const first = await aQueuedPush(purged, {
          id: anIdStarting('0'),
          ...heldBy,
        })
        const next = await aQueuedPush(purged, {
          id: anIdStarting('8'),
          ...heldBy,
        })
        return { purged, first, next }
      })

      expect({ ...seen, late: await statusOf(late) }).toEqual({
        sweepWaited: 1,
        moved: 1,
        purge: 'Success',
        deadlocks: 0,
        left: { accounts: 0, deadLetters: 0 },
        staleAtTheRead: leaves,
        late: 'queued',
      })
      expect({ moved: await swept(), late: await statusOf(late) }).toEqual({
        moved: 1,
        late: leaves,
      })
    }
  )

  it('names a plant that is left in the dead letter of a push failed for the last time when the first plant of the message is removed', async () => {
    const userId = await aUserWithADevice()
    const removed = await aPlantRemovedBeforeItsMessageArrives(userId)
    const plantId = await aPlantOf(userId)
    const id = await aQueuedPush(userId, {
      type: 'plant_anniversary',
      plantId,
      retryCount: 2,
    })
    const messageId = `exhausted-${id}`

    expect(await consumed(messageId, userId, id, [removed, plantId])).toEqual({
      ending: 'Success',
      acked: 1,
    })
    expect(await recordedFor(messageId, id)).toEqual({
      status: 'failed',
      deadLetters: [{ plantId }],
    })
  })

  it('names a plant that is left in the dead letter of an unconfirmed earlier push when the first plant of the message is removed', async () => {
    const userId = await aUserWithADevice()
    const removed = await aPlantRemovedBeforeItsMessageArrives(userId)
    const plantId = await aPlantOf(userId)
    const messageId = `redelivered-${crypto.randomUUID()}`
    const id = await aQueuedPush(userId, {
      type: 'plant_anniversary',
      plantId,
      deliveryMessageId: messageId,
      deliveryClaim: 'the-dequeue-before',
      pushStartedAt: new Date(Date.now() - MINUTE),
    })

    expect(await consumed(messageId, userId, id, [removed, plantId])).toEqual({
      ending: 'Success',
      acked: 1,
    })
    expect(await recordedFor(messageId, id)).toEqual({
      status: 'failed',
      deadLetters: [{ plantId }],
    })
  })

  it('removes the plant the dead letter names in place of a removed first plant while the worker is about to write it', async () => {
    const userId = await aUserWithADevice()
    const removed = await aPlantRemovedBeforeItsMessageArrives(userId)
    const plantId = await aPlantOf(userId)
    const id = await aQueuedPush(userId, {
      type: 'plant_anniversary',
      plantId,
      retryCount: 2,
    })
    const messageId = `exhausted-${id}`

    const outcome = await deleteWhileTheWorkerIsPaused(
      userId,
      () => consumed(messageId, userId, id, [removed, plantId]),
      remove(userId, plantId)
    )

    expect(outcome).toEqual({
      paused: 1,
      worker: { ending: 'Success', acked: 1 },
      delete: 'Success',
      deadlocks: 0,
    })
    expect(await plantsLeft(plantId)).toBe(0)
    // The removal ran after the dead letter was written under the plant: it
    // deleted the notification and set `plant_id` to null.
    expect(await recordedFor(messageId, id)).toEqual({
      status: undefined,
      deadLetters: [{ plantId: null }],
    })
  })

  it('names no plant in the dead letter of a message whose every plant is removed', async () => {
    const userId = await aUserWithADevice()
    const removed = await aPlantRemovedBeforeItsMessageArrives(userId)
    const id = await aQueuedPush(userId, { retryCount: 2 })
    const messageId = `exhausted-${id}`

    expect(await consumed(messageId, userId, id, [removed])).toEqual({
      ending: 'Success',
      acked: 1,
    })
    expect(await recordedFor(messageId, id)).toEqual({
      status: 'failed',
      deadLetters: [{ plantId: null }],
    })
  })

  const aPlantOnACanopyOf = async (
    ownerId: string,
    memberIds: ReadonlyArray<string> = []
  ) => {
    const [canopy] = await db
      .insert(schema.canopies)
      .values({ name: 'Home' })
      .returning({ id: schema.canopies.id })
    if (!canopy) throw new Error('canopy insert returned nothing')
    await db.insert(schema.canopyMembers).values([
      { canopyId: canopy.id, userId: ownerId, role: 'owner' },
      ...Array.map(memberIds, (userId) => ({
        canopyId: canopy.id,
        userId,
        role: 'member' as const,
      })),
    ])
    const [plant] = await db
      .insert(schema.plants)
      .values({
        canopyId: canopy.id,
        createdByUserId: ownerId,
        name: 'Shared fern',
        health: 'HEALTHY',
        humidityRating: Rating.make(3),
        lightingRating: Rating.make(3),
        petToxicityRating: Rating.make(1),
        wateringRating: Rating.make(3),
      })
      .returning({ id: schema.plants.id })
    if (!plant) throw new Error('plant insert returned nothing')
    return plant.id
  }

  const aMemberWithAPlantOnTheirCanopy = async (
    seat: 'beside the owner' | 'alone' = 'beside the owner'
  ) => {
    const userId = await aUserWithADevice()
    const plantId =
      seat === 'alone'
        ? await aPlantOnACanopyOf(userId)
        : await aPlantOnACanopyOf(await aUserWithADevice(), [userId])
    return { userId, plantId }
  }

  it('purges a canopy member while the worker claims the two rows of a message, of which the purge has deleted the one on a canopy plant', async () => {
    const { userId, plantId } = await aMemberWithAPlantOnTheirCanopy()
    const onCanopyPlant = await aQueuedPush(userId, {
      id: anIdStarting('f'),
      type: 'nudge_to_water',
      plantId,
    })
    const claimedFirst = await aQueuedPush(userId, { id: anIdStarting('0') })

    const outcome = await raced(
      `BEFORE DELETE ON notifications FOR EACH ROW WHEN (OLD.id = '${onCanopyPlant}')`,
      purge(userId),
      () =>
        consumedAll(`claimed-${crypto.randomUUID()}`, userId, [
          claimedFirst,
          onCanopyPlant,
        ])
    )

    expect(outcome).toEqual({
      paused: 1,
      first: 'Success',
      second: { ending: 'Success', acked: 1 },
      deadlocks: 0,
    })
    expect(await leftOf(userId)).toEqual({ accounts: 0, deadLetters: 0 })
  })

  it.each(Object.entries(DELIVERY_MOVES))(
    'purges a canopy member while %s writes the one row of a message, on a canopy plant',
    async (_move, write) => {
      const { userId, plantId } = await aMemberWithAPlantOnTheirCanopy()
      const onCanopyPlant = await aQueuedPush(userId, {
        type: 'nudge_to_water',
        plantId,
        ...THIS_DEQUEUE,
      })

      const outcome = await raced(
        `BEFORE DELETE ON notifications FOR EACH ROW WHEN (OLD.id = '${onCanopyPlant}')`,
        purge(userId),
        () =>
          endingOf(
            transactQuietly(
              Effect.flatMap(NotificationDelivery, (delivery) =>
                write(delivery, [onCanopyPlant])
              )
            )
          )
      )

      expect(outcome).toEqual({
        paused: 1,
        first: 'Success',
        second: 'Success',
        deadlocks: 0,
      })
      expect(await leftOf(userId)).toEqual({ accounts: 0, deadLetters: 0 })
    }
  )

  const onVacation = (userId: string) =>
    db
      .update(schema.users)
      .set({
        vacationStatus: 'active',
        vacationStart: new Date(Date.now() - 24 * 60 * MINUTE),
        vacationEnd: new Date(Date.now() + 5 * 24 * 60 * MINUTE),
      })
      .where(eq(schema.users.id, userId))

  const aPendingPush = (userId: string) =>
    aQueuedPush(userId, { status: 'pending', queuedAt: null })

  it.each(Object.entries(DELIVERY_MOVES))(
    'purges an account on vacation while %s writes the one row of a message, which the vacation mutes and no message holds yet',
    async (_move, write) => {
      const userId = await aUserWithADevice()
      await onVacation(userId)
      const muted = await aPendingPush(userId)

      const outcome = await raced(
        `BEFORE DELETE ON notifications FOR EACH ROW WHEN (OLD.id = '${muted}')`,
        purge(userId),
        () =>
          endingOf(
            transactQuietly(
              Effect.flatMap(NotificationDelivery, (delivery) =>
                write(delivery, [muted])
              )
            )
          )
      )

      expect(outcome).toEqual({
        paused: 1,
        first: 'Success',
        second: 'Success',
        deadlocks: 0,
      })
      expect(await leftOf(userId)).toEqual({ accounts: 0, deadLetters: 0 })
    }
  )

  it.each(['beside the owner', 'alone'] as const)(
    'purges a canopy member on vacation, %s in the canopy, and locks no notification of theirs before it deletes the account',
    async (seat) => {
      const { userId, plantId } = await aMemberWithAPlantOnTheirCanopy(seat)
      await onVacation(userId)
      const notifications = [
        await aQueuedPush(userId, { type: 'nudge_to_water', plantId }),
        await aQueuedPush(userId, {}),
        await aPendingPush(userId),
      ]

      const outcome = await raced(
        `BEFORE DELETE ON users FOR EACH ROW WHEN (OLD.id = '${userId}')`,
        purge(userId),
        async () => {
          const { rows } = await pool.query<{ id: string }>(
            'SELECT id FROM notifications WHERE user_id = $1 FOR UPDATE SKIP LOCKED',
            [userId]
          )
          return Array.map(rows, (row) => row.id).sort()
        }
      )

      expect(outcome).toEqual({
        paused: 1,
        first: 'Success',
        second: [...notifications].sort(),
        deadlocks: 0,
      })
      expect(await leftOf(userId)).toEqual({ accounts: 0, deadLetters: 0 })
    }
  )
  /**
   * An owner with two plants, and the reminders a caretaker has on them.
   * The purge of the owner deletes its plants in the order they were
   * added, and with each plant its reminders. So it deletes `last` first,
   * where a move takes `first`, then `next`, then `last`: by id, by
   * schedule and by the order they were written.
   */
  const remindersOnThePlantsOf = async (
    owner: string,
    caretaker: string,
    heldBy: Partial<typeof THIS_DEQUEUE>
  ) => {
    const deletedFirst = await aPlantOf(owner)
    const deletedLast = await aPlantOf(owner)
    const first = await aQueuedPush(caretaker, {
      id: anIdStarting('0'),
      type: 'watering_reminder',
      plantId: deletedLast,
      scheduledAt: new Date(Date.now() - 9 * MINUTE),
      ...heldBy,
    })
    const next = await aQueuedPush(caretaker, {
      id: anIdStarting('8'),
      type: 'misting_reminder',
      plantId: deletedLast,
      scheduledAt: new Date(Date.now() - 6 * MINUTE),
      ...heldBy,
    })
    const last = await aQueuedPush(caretaker, {
      id: anIdStarting('f'),
      type: 'watering_reminder',
      plantId: deletedFirst,
      scheduledAt: new Date(Date.now() - 3 * MINUTE),
      ...heldBy,
    })
    return { plants: [deletedFirst, deletedLast], first, next, last }
  }

  const aCaretakerWithRemindersOnThePlantsOfAnOwner = async (
    heldBy: Partial<typeof THIS_DEQUEUE>
  ) => {
    const owner = await aUserWithADevice()
    const caretaker = await aUserWithADevice()
    return {
      owner,
      caretaker,
      ...(await remindersOnThePlantsOf(owner, caretaker, heldBy)),
    }
  }

  it.each(Object.entries(HELD_MOVES))(
    'purges an owner while %s moves the reminders a caretaker has on their plants, of which the purge has deleted one',
    async (_name, { heldBy, move }) => {
      const { owner, caretaker, first, next, last } =
        await aCaretakerWithRemindersOnThePlantsOfAnOwner(heldBy)

      const outcome = await raced(
        `BEFORE DELETE ON notifications FOR EACH ROW WHEN (OLD.id = '${last}')`,
        purge(owner),
        () =>
          endingOf(
            transactQuietly(
              Effect.flatMap(NotificationDelivery, (delivery) =>
                move(delivery, [first, next, last])
              )
            )
          )
      )

      expect({
        ...outcome,
        left: await leftOf(owner),
        accountOfTheCaretaker: (await leftOf(caretaker)).accounts,
        remindersOfTheCaretaker: await notificationsOf(caretaker),
      }).toEqual({
        ...PURGED_AROUND_THE_WRITE,
        accountOfTheCaretaker: 1,
        remindersOfTheCaretaker: 0,
      })
    }
  )

  it.each(Object.entries(HELD_MOVES))(
    'purges an owner while %s holds the first of the reminders a caretaker has on their plants and waits for the next',
    async (_name, { heldBy, move }) => {
      const { owner, caretaker, first, next, last } =
        await aCaretakerWithRemindersOnThePlantsOfAnOwner(heldBy)

      const outcome = await racedBehindARow(
        next,
        () =>
          endingOf(
            transactQuietly(
              Effect.flatMap(NotificationDelivery, (delivery) =>
                move(delivery, [first, next, last])
              )
            )
          ),
        purge(owner)
      )

      expect({
        ...outcome,
        left: await leftOf(owner),
        accountOfTheCaretaker: (await leftOf(caretaker)).accounts,
        remindersOfTheCaretaker: await notificationsOf(caretaker),
      }).toEqual({
        ...PURGED_AROUND_THE_WRITE,
        accountOfTheCaretaker: 1,
        remindersOfTheCaretaker: 0,
      })
    }
  )

  it.each(Object.entries(SWEEPS))(
    'purges an owner on whose plants reminders of a caretaker turn stale while %s waits for the account of the caretaker, and leaves those reminders to the purge',
    async (_name, entry) => {
      const { swept, seen } = await sweptBehindAnAccount(
        entry,
        async (caretaker) => {
          const owner = await aUserWithADevice()
          const { first, next } = await remindersOnThePlantsOf(
            owner,
            caretaker,
            entry.heldBy
          )
          return { purged: owner, first, next }
        }
      )

      expect(seen).toEqual({
        sweepWaited: 1,
        moved: 1,
        purge: 'Success',
        deadlocks: 0,
        left: { accounts: 0, deadLetters: 0 },
        staleAtTheRead: entry.leaves,
      })
      expect(await swept()).toBe(0)
    }
  )

  it.each(Object.entries(SWEEPS))(
    'purges an owner on whose plants reminders of a caretaker turn stale while %s waits for the account of the caretaker, who has a stale reminder on a canopy plant, and moves that one only',
    async (_name, entry) => {
      const { heldBy, leaves } = entry
      const onACanopyPlant = { id: '' }

      const { swept, seen } = await sweptBehindAnAccount(
        entry,
        async (caretaker) => {
          onACanopyPlant.id = await aQueuedPush(caretaker, {
            type: 'nudge_to_water',
            plantId: await aPlantOnACanopyOf(caretaker),
            queuedAt: new Date(Date.now() - 10 * MINUTE),
            ...heldBy,
          })
          const owner = await aUserWithADevice()
          const { first, next } = await remindersOnThePlantsOf(
            owner,
            caretaker,
            heldBy
          )
          return { purged: owner, first, next }
        }
      )

      expect({
        ...seen,
        onACanopyPlant: await statusOf(onACanopyPlant.id),
      }).toEqual({
        sweepWaited: 1,
        moved: 2,
        purge: 'Success',
        deadlocks: 0,
        left: { accounts: 0, deadLetters: 0 },
        staleAtTheRead: leaves,
        onACanopyPlant: leaves,
      })
      expect(await swept()).toBe(0)
    }
  )

  it('purges an owner whose plants a caretaker tends, and locks no reminder of the caretaker before it deletes the account', async () => {
    const { owner, caretaker, plants, first, next, last } =
      await aCaretakerWithRemindersOnThePlantsOfAnOwner({})
    const [delegation] = await db
      .insert(schema.careDelegations)
      .values({
        ownerId: owner,
        caretakerId: caretaker,
        status: 'active',
        startDate: new Date(Date.now() - 24 * 60 * MINUTE),
        endDate: new Date(Date.now() + 5 * 24 * 60 * MINUTE),
      })
      .returning({ id: schema.careDelegations.id })
    if (!delegation) throw new Error('delegation insert returned nothing')
    await db.insert(schema.delegationPlants).values(
      Array.map(plants, (plantId) => ({
        delegationId: delegation.id,
        plantId,
      }))
    )

    const outcome = await raced(
      `BEFORE DELETE ON users FOR EACH ROW WHEN (OLD.id = '${owner}')`,
      purge(owner),
      async () => {
        const { rows } = await pool.query<{ id: string }>(
          'SELECT id FROM notifications WHERE user_id = $1 FOR UPDATE SKIP LOCKED',
          [caretaker]
        )
        return Array.map(rows, (row) => row.id).sort()
      }
    )

    expect(outcome).toEqual({
      paused: 1,
      first: 'Success',
      second: [first, next, last].sort(),
      deadlocks: 0,
    })
    expect(await leftOf(owner)).toEqual({ accounts: 0, deadLetters: 0 })
  })

  it('purges an owner who has deleted one plant while the worker holds the plants a message of a caretaker names, and both end well after the deadlock', async () => {
    const owner = await aUserWithADevice()
    const caretaker = await aUserWithADevice()
    const aPlantWithId = async (id: string) => {
      await db.insert(schema.plants).values({
        id,
        userId: owner,
        createdByUserId: owner,
        name: 'Fern',
        health: 'HEALTHY',
        humidityRating: Rating.make(3),
        lightingRating: Rating.make(3),
        petToxicityRating: Rating.make(1),
        wateringRating: Rating.make(3),
      })
      return id
    }
    // The purge deletes the plants in the order they were added. The hold
    // takes them by id.
    const deletedFirst = await aPlantWithId(anIdStarting('f'))
    const pausedAt = await aPlantWithId(anIdStarting('8'))
    const heldFirst = await aPlantWithId(anIdStarting('0'))

    const outcome = await raced(
      `BEFORE DELETE ON plants FOR EACH ROW WHEN (OLD.id = '${pausedAt}')`,
      purge(owner),
      () =>
        endingOf(
          transactQuietly(
            Effect.flatMap(DeadLetterRepository, (deadLetters) =>
              deadLetters.holdNamed({
                userId: caretaker,
                plantIds: [heldFirst, deletedFirst],
              })
            )
          )
        )
    )

    expect({
      ...outcome,
      left: await leftOf(owner),
      accountOfTheCaretaker: (await leftOf(caretaker)).accounts,
    }).toEqual({
      ...DEADLOCKED_AND_RETRIED,
      left: { accounts: 0, deadLetters: 0 },
      accountOfTheCaretaker: 1,
    })
  })

  it('purges an owner when the purge is the one Postgres ends, having waited first for a plant the worker holds', async () => {
    const owner = await aUserWithADevice()
    const caretaker = await aUserWithADevice()
    const deletedFirst = await aPlantOf(owner)
    const heldFirst = await aPlantOf(owner)
    const before = await deadlocks(pool)
    const gate = await pool.connect()

    try {
      await gate.query('SELECT pg_advisory_lock($1, 0)', [PAUSE_KEYSPACE])
      const seen = await inTurn(
        () =>
          endingOf(
            transactQuietly(
              Effect.gen(function* () {
                const deadLetters = yield* DeadLetterRepository
                const sql = yield* SqlClient.SqlClient
                yield* deadLetters.holdNamed({
                  userId: caretaker,
                  plantIds: [heldFirst],
                })
                yield* sql`SELECT pg_advisory_xact_lock(${PAUSE_KEYSPACE}, 0)`
                yield* deadLetters.holdNamed({
                  userId: caretaker,
                  plantIds: [deletedFirst],
                })
              })
            )
          ),
        purge(owner),
        () => gate.query('SELECT pg_advisory_unlock_all()')
      )

      expect({
        ...seen,
        deadlocks: (await deadlocks(pool)) - before,
        left: await leftOf(owner),
      }).toEqual({
        ...DEADLOCKED_AND_RETRIED,
        left: { accounts: 0, deadLetters: 0 },
      })
    } finally {
      await gate.query('SELECT pg_advisory_unlock_all()')
      gate.release()
    }
  })
})
