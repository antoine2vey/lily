import {
  freezeClock,
  SUNDAY_10_IN_PARIS,
} from '@lily/api/__tests__/fixtures/clock'
import { createTestNotification } from '@lily/api/__tests__/fixtures/notifications'
import { makeUserWithSettings } from '@lily/api/__tests__/fixtures/users'
import { createMockEngagementRepository } from '@lily/api/__tests__/mocks/engagement.repository'
import { notificationMocks } from '@lily/api/__tests__/mocks/notification-table'
import type { UserWithSettings } from '@lily/api/repositories/engagement.repository'
import { streakMilestone } from '@lily/api/services/engagement-scheduler/scheduler'
import { runRules } from '@lily/api/services/helpers/engagement-rules'
import type { Notification } from '@lily/shared/notification'
import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

// The runner records a slot only while a window of the local day is left.
freezeClock(SUNDAY_10_IN_PARIS)

const processStreakMilestones = (
  users: ReadonlyArray<UserWithSettings>,
  streaks: ReadonlyMap<string, number>
) => runRules('engagement-scheduler', users, [streakMilestone(streaks)])

describe('processStreakMilestones', () => {
  it('creates notification on exact 7-day streak milestone', async () => {
    const user = makeUserWithSettings({ id: 'user-1' })
    const streakMap = new Map([['user-1', 7]])
    const notifications: Notification[] = []

    const layer = Layer.mergeAll(
      createMockEngagementRepository(),
      notificationMocks(notifications).repository
    )

    await Effect.runPromise(
      processStreakMilestones([user], streakMap).pipe(Effect.provide(layer))
    )

    expect(notifications).toHaveLength(1)
    expect(notifications[0]?.type).toBe('streak_milestone')
    expect(notifications[0]?.status).toBe('pending')
    expect(notifications[0]?.metadata).toEqual({})
    expect(notifications[0]?.userId).toBe('user-1')
  })

  it('skips non-milestone streak value', async () => {
    const user = makeUserWithSettings({ id: 'user-1' })
    const streakMap = new Map([['user-1', 8]])
    const notifications: Notification[] = []

    const layer = Layer.mergeAll(
      createMockEngagementRepository(),
      notificationMocks(notifications).repository
    )

    await Effect.runPromise(
      processStreakMilestones([user], streakMap).pipe(Effect.provide(layer))
    )

    expect(notifications).toHaveLength(0)
  })

  it('dedup: skips if already sent for this milestone', async () => {
    const user = makeUserWithSettings({ id: 'user-1' })
    const streakMap = new Map([['user-1', 14]])
    const sent = createTestNotification({
      userId: 'user-1',
      type: 'streak_milestone',
    })
    const notifications: Notification[] = [sent]

    const layer = Layer.mergeAll(
      createMockEngagementRepository({}),
      notificationMocks(notifications).repository
    )

    await Effect.runPromise(
      processStreakMilestones([user], streakMap).pipe(Effect.provide(layer))
    )

    expect(notifications).toEqual([sent])
  })
})
