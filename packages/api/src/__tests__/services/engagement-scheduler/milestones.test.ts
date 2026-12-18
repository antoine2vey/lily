import {
  freezeClock,
  SUNDAY_10_IN_PARIS,
} from '@lily/api/__tests__/fixtures/clock'
import { createTestNotification } from '@lily/api/__tests__/fixtures/notifications'
import { createMockEngagementRepository } from '@lily/api/__tests__/mocks/engagement.repository'
import { notificationMocks } from '@lily/api/__tests__/mocks/notification-table'
import type { UserWithSettings } from '@lily/api/repositories/engagement.repository'
import { plantParentMilestone } from '@lily/api/services/engagement-scheduler/scheduler'
import { runRules } from '@lily/api/services/helpers/engagement-rules'
import { ZoneName } from '@lily/shared'
import type { Notification } from '@lily/shared/notification'
import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

// The runner records a slot only while a window of the local day is left.
freezeClock(SUNDAY_10_IN_PARIS)

const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000)

const makeUser = (
  overrides: Partial<UserWithSettings> & { id: string }
): UserWithSettings => ({
  tips: true,
  personalizedTips: false,
  timezone: ZoneName.make('Europe/Paris'),
  doNotDisturb: false,
  doNotDisturbStart: null,
  doNotDisturbEnd: null,
  language: 'en',
  createdAt: daysAgo(30),
  vacationStatus: 'none',
  vacationStart: null,
  vacationEnd: null,
  ...overrides,
})

const processPlantParentMilestones = (users: ReadonlyArray<UserWithSettings>) =>
  runRules('engagement-scheduler', users, [plantParentMilestone])

describe('processPlantParentMilestones', () => {
  it('creates notification on exact 7-day milestone', async () => {
    const user = makeUser({
      id: 'user-1',
      createdAt: daysAgo(7),
    })
    const notifications: Notification[] = []

    const layer = Layer.mergeAll(
      createMockEngagementRepository(),
      notificationMocks(notifications).repository
    )

    await Effect.runPromise(
      processPlantParentMilestones([user]).pipe(Effect.provide(layer))
    )

    expect(notifications).toHaveLength(1)
    expect(notifications[0]?.type).toBe('plant_parent_milestone')
    expect(notifications[0]?.status).toBe('pending')
    expect(notifications[0]?.metadata).toEqual({})
    expect(notifications[0]?.userId).toBe('user-1')
  })

  it('skips non-milestone day', async () => {
    const user = makeUser({
      id: 'user-1',
      createdAt: daysAgo(8),
    })
    const notifications: Notification[] = []

    const layer = Layer.mergeAll(
      createMockEngagementRepository(),
      notificationMocks(notifications).repository
    )

    await Effect.runPromise(
      processPlantParentMilestones([user]).pipe(Effect.provide(layer))
    )

    expect(notifications).toHaveLength(0)
  })

  it('dedup: skips if already sent for this milestone', async () => {
    const user = makeUser({
      id: 'user-1',
      createdAt: daysAgo(90),
    })
    const sent = createTestNotification({
      userId: 'user-1',
      type: 'plant_parent_milestone',
    })
    const notifications: Notification[] = [sent]

    const layer = Layer.mergeAll(
      createMockEngagementRepository({}),
      notificationMocks(notifications).repository
    )

    await Effect.runPromise(
      processPlantParentMilestones([user]).pipe(Effect.provide(layer))
    )

    expect(notifications).toEqual([sent])
  })
})
