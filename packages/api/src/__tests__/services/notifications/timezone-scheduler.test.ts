import { calculateScheduledAt } from '@lily/api/services/notifications/timezone-scheduler'
import { ZoneName } from '@lily/shared'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

const createFutureDate = (daysFromNow: number, hours = 12): Date => {
  const date = new Date()
  date.setDate(date.getDate() + daysFromNow)
  date.setUTCHours(hours, 0, 0, 0)
  return date
}

describe('calculateScheduledAt', () => {
  it('should schedule notification at 9 AM UTC by default', async () => {
    const baseDate = createFutureDate(7, 12)

    const result = await Effect.runPromise(
      calculateScheduledAt(baseDate, ZoneName.make('UTC'), null)
    )

    // Should be scheduled at 9 AM UTC
    expect(result.getUTCHours()).toBe(9)
    expect(result.getUTCMinutes()).toBe(0)
    // The date should be the same as baseDate since 9 AM is before noon
    expect(result.getUTCDate()).toBe(baseDate.getUTCDate())
  })

  it('should fall back to 09:00 for invalid time format', async () => {
    const baseDate = createFutureDate(7, 12)

    const result = await Effect.runPromise(
      calculateScheduledAt(baseDate, ZoneName.make('UTC'), 'invalid-time')
    )

    // Should fall back to 9 AM
    expect(result.getUTCHours()).toBe(9)
    expect(result.getUTCMinutes()).toBe(0)
  })

  it('should handle different preferred times correctly', async () => {
    const baseDate = createFutureDate(7, 12)

    const morningResult = await Effect.runPromise(
      calculateScheduledAt(baseDate, ZoneName.make('UTC'), '07:30')
    )
    expect(morningResult.getUTCHours()).toBe(7)
    expect(morningResult.getUTCMinutes()).toBe(30)

    const eveningResult = await Effect.runPromise(
      calculateScheduledAt(baseDate, ZoneName.make('UTC'), '20:00')
    )
    expect(eveningResult.getUTCHours()).toBe(20)
    expect(eveningResult.getUTCMinutes()).toBe(0)
  })
})
