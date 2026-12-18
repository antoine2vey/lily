import { callTool, connectionWith } from '@lily/mcp/__tests__/mocks/call-tool'
import type { VacationState } from '@lily/shared'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

const getVacation = (state: VacationState) =>
  callTool('get_vacation', {}, connectionWith(['account:read']), {
    getVacation: Effect.succeed(state),
  })

// The app stores a picked day as the UTC midnight of that day.
const DEC_10 = new Date('2026-12-10T00:00:00.000Z')
const DEC_20 = new Date('2026-12-20T00:00:00.000Z')

describe('get_vacation', () => {
  it('reports an active vacation with the days the user picked', async () => {
    const result = await getVacation({
      status: 'active',
      startDate: DEC_10,
      endDate: DEC_20,
    })

    expect(result).toEqual({
      isError: false,
      text: 'You are on vacation. It started on 2026-12-10 and ends on 2026-12-20. Lily sends you no care reminders until then.',
    })
  })

  it('reports a scheduled vacation as not started', async () => {
    const result = await getVacation({
      status: 'scheduled',
      startDate: DEC_10,
      endDate: DEC_20,
    })

    expect(result).toEqual({
      isError: false,
      text: 'You have a vacation planned. It starts on 2026-12-10 and ends on 2026-12-20. Lily sends you care reminders until it starts.',
    })
  })

  it('reads a picked day as its UTC calendar day, whatever the instant', async () => {
    const result = await getVacation({
      status: 'scheduled',
      startDate: new Date('2026-12-10T23:30:00.000Z'),
      endDate: DEC_20,
    })

    expect(result.text).toContain('It starts on 2026-12-10 ')
  })

  it.each([
    { status: 'none', startDate: null, endDate: null },
    { status: 'none', startDate: DEC_10, endDate: DEC_20 },
  ] satisfies ReadonlyArray<VacationState>)(
    'says there is no vacation for %j',
    async (state) => {
      const result = await getVacation(state)

      expect(result).toEqual({
        isError: false,
        text: 'You have no vacation set in Lily.',
      })
    }
  )
})
