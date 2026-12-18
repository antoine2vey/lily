import { InMemoryEventBusLive } from '@lily/api/services/event-bus/memory.provider'
import { EventBus } from '@lily/api/services/event-bus/service'
import type { AppEvent } from '@lily/api/services/event-bus/types'
import { Effect, Queue } from 'effect'
import { describe, expect, it } from 'vitest'

describe('InMemoryEventBus', () => {
  describe('subscribe', () => {
    it('should receive published events', async () => {
      const events: AppEvent[] = []

      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const eventBus = yield* EventBus

            const queue = yield* eventBus.subscribe

            yield* eventBus.publish({
              _tag: 'PlantCreated',
              userId: 'user-1',
              plantId: 'plant-1',
            })

            const event = yield* Queue.take(queue)
            events.push(event)
          })
        ).pipe(Effect.provide(InMemoryEventBusLive))
      )

      expect(events).toHaveLength(1)
      expect(events[0]?._tag).toBe('PlantCreated')
    })
  })

  describe('publish/subscribe integration', () => {
    it('should maintain event order', async () => {
      const receivedEvents: AppEvent[] = []

      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const eventBus = yield* EventBus
            const queue = yield* eventBus.subscribe

            for (let i = 1; i <= 5; i++) {
              yield* eventBus.publish({
                _tag: 'PlantCreated',
                userId: 'user-1',
                plantId: `plant-${i}`,
              })
            }

            for (let i = 0; i < 5; i++) {
              const event = yield* Queue.take(queue)
              receivedEvents.push(event)
            }
          })
        ).pipe(Effect.provide(InMemoryEventBusLive))
      )

      expect(receivedEvents).toHaveLength(5)
      for (let i = 0; i < 5; i++) {
        const event = receivedEvents[i]
        if (event?._tag === 'PlantCreated') {
          expect(event.plantId).toBe(`plant-${i + 1}`)
        }
      }
    })
  })
})
