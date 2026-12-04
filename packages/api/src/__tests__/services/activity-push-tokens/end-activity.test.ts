import { createMockActivityPushTokenRepository } from '@lily/api/__tests__/mocks/activity-push-token.repository'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { ActivityPushTokenRepository } from '@lily/api/repositories/activity-push-token.repository'
import { endActivity } from '@lily/api/services/activity-push-tokens/endpoints/end-activity'
import { ActivityNotFoundError, type ActivityPushToken } from '@lily/shared'
import { failureOf } from '@lily/shared/testing'
import { Effect, Exit, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

const card: ActivityPushToken = {
  id: 'row-1',
  userId: 'user-1',
  deviceTokenId: 'phone',
  kind: 'update',
  activityId: 'card-on-phone',
  token: 'update-token',
  status: 'active',
  startedAt: new Date('2026-12-04T05:33:20Z'),
  endsAt: null,
  lastConfirmedAt: null,
  lastFailedAt: null,
  lastStartSentAt: null,
  startActivityId: null,
  startConfirmedAt: null,
  updatedAt: new Date('2026-12-04T05:33:20Z'),
}

const endAs = (userId: string, activityId: string) => {
  const layer = Layer.mergeAll(
    createMockActivityPushTokenRepository({ tokens: [card] }),
    createMockCurrentUser({ id: userId })
  )
  return Effect.runPromise(
    Effect.gen(function* () {
      const exit = yield* Effect.exit(endActivity(activityId))
      const repo = yield* ActivityPushTokenRepository
      return {
        exit,
        running: yield* repo.findActiveActivitiesByUserId('user-1'),
      }
    }).pipe(Effect.provide(layer))
  )
}

describe('endActivity', () => {
  it('ends the caller’s card', async () => {
    const { exit, running } = await endAs('user-1', 'card-on-phone')

    expect(exit).toStrictEqual(Exit.succeed({ message: 'ended' }))
    expect(running).toEqual([])
  })

  it('answers ActivityNotFoundError for a card no row holds, and ends nothing', async () => {
    const { exit, running } = await endAs('user-1', 'card-replaced-since')

    expect(failureOf(exit)).toBeInstanceOf(ActivityNotFoundError)
    expect(running).toHaveLength(1)
  })

  it("answers another user's card like a card no row holds, and ends nothing", async () => {
    const { exit, running } = await endAs('user-2', 'card-on-phone')

    expect(failureOf(exit)).toBeInstanceOf(ActivityNotFoundError)
    expect(running).toHaveLength(1)
  })
})
