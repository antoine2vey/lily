import { CareDay, type CareType } from '@lily/shared'
import type { PlantCareSchedule } from '@lily/shared/plant'

/**
 * A schedule whose owner changed timezone after the last schedule write.
 * `nextCareAt` is still the start of `dueDay` in Pacific/Kiritimati (UTC+14),
 * an instant that falls on the day before `dueDay` in every other zone.
 */
export const scheduleOfMovedOwner = (
  careType: CareType,
  dueDay: string,
  inDays: number
): PlantCareSchedule => ({
  careType,
  frequencyDays: 7,
  lastCareAt: null,
  nextCareAt: new Date(Date.parse(`${dueDay}T00:00:00.000Z`) - 14 * 3_600_000),
  dueDay: CareDay.make(dueDay),
  status: { _tag: 'Upcoming', inDays },
})
