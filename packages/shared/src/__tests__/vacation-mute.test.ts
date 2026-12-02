import { describe, expect, it } from 'vitest'
import { ZoneName } from '../domains/common/date/zone-name'
import { isOnVacation } from '../domains/vacation/schema'

const scheduledIn = (zone: string) => ({
  timezone: ZoneName.make(zone),
  vacationStatus: 'scheduled' as const,
  vacationStart: new Date('2024-06-17T00:00:00.000Z'),
  vacationEnd: new Date('2024-06-20T00:00:00.000Z'),
})

describe('isOnVacation, before the scheduler starts or ends the vacation', () => {
  it.each([
    ['America/Los_Angeles', '2024-06-17T06:59:00Z', false],
    ['America/Los_Angeles', '2024-06-17T07:00:00Z', true],
    ['America/Los_Angeles', '2024-06-20T06:59:00Z', true],
    ['America/Los_Angeles', '2024-06-20T07:00:00Z', false],
    ['Pacific/Kiritimati', '2024-06-16T09:59:00Z', false],
    ['Pacific/Kiritimati', '2024-06-16T10:00:00Z', true],
    ['Pacific/Kiritimati', '2024-06-19T09:59:00Z', true],
    ['Pacific/Kiritimati', '2024-06-19T10:00:00Z', false],
  ])('in %s at %s, away from June 17 to June 20: %s', (zone, now, muted) => {
    expect(isOnVacation(scheduledIn(zone), new Date(now))).toBe(muted)
  })

  it('reads the picked days in the default zone of an account that stores none', () => {
    const user = { ...scheduledIn('UTC'), timezone: null }
    expect(isOnVacation(user, new Date('2024-06-16T23:59:00Z'))).toBe(false)
    expect(isOnVacation(user, new Date('2024-06-17T00:00:00Z'))).toBe(true)
  })

  it('mutes an active vacation and never one that is not set', () => {
    const now = new Date('2024-06-01T00:00:00Z')
    expect(
      isOnVacation({ ...scheduledIn('UTC'), vacationStatus: 'active' }, now)
    ).toBe(true)
    expect(
      isOnVacation({ ...scheduledIn('UTC'), vacationStatus: 'none' }, now)
    ).toBe(false)
  })
})
