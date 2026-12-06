import { apiFailure } from '@lily/mcp/__tests__/mocks/api-error'
import { callTool, connectionWith } from '@lily/mcp/__tests__/mocks/call-tool'
import { ApiRefusedError, type IApiClient } from '@lily/mcp/api-client'
import type { VacationState } from '@lily/shared'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

const SCHEDULED: VacationState = {
  status: 'scheduled',
  startDate: new Date('2026-12-20T00:00:00.000Z'),
  endDate: new Date('2026-12-27T00:00:00.000Z'),
}

const NONE: VacationState = { status: 'none', startDate: null, endDate: null }

const vacation = async (
  args: Record<string, unknown>,
  api: {
    readonly set?: ReturnType<IApiClient['setVacation']>
    readonly cancel?: IApiClient['cancelVacation']
  } = {}
) => {
  const calls: unknown[] = []
  const result = await callTool(
    'set_vacation',
    args,
    connectionWith(['account:write']),
    {
      setVacation: (days) => {
        calls.push({ set: days })
        return api.set ?? Effect.succeed(SCHEDULED)
      },
      cancelVacation: Effect.suspend(() => {
        calls.push('cancel')
        return api.cancel ?? Effect.succeed(NONE)
      }),
    }
  )
  return { calls, result }
}

describe('set_vacation', () => {
  it('sends the days the user picked and reads back the vacation', async () => {
    const { calls, result } = await vacation({
      startDate: '2026-12-20',
      endDate: '2026-12-27',
    })

    expect(calls).toEqual([{ set: { start: '2026-12-20', end: '2026-12-27' } }])
    expect(result).toEqual({
      isError: false,
      text: 'Vacation saved. You have a vacation planned. It starts on 2026-12-20 and ends on 2026-12-27. Lily sends you care reminders until it starts.',
    })
  })

  it('cancels the vacation', async () => {
    const { calls, result } = await vacation({ cancel: true })

    expect(calls).toEqual(['cancel'])
    expect(result).toEqual({
      isError: false,
      text: 'Your vacation is cancelled. Lily sends your care reminders again.',
    })
  })

  it('answers a cancel with no vacation as done', async () => {
    const { result } = await vacation(
      { cancel: true },
      { cancel: apiFailure(404, 'DELETE') }
    )

    expect(result).toEqual({
      isError: false,
      text: 'You have no vacation set in Lily, so there was nothing to cancel.',
    })
  })

  it.each([
    ['one day only', { startDate: '2026-12-20' }],
    ['no argument', {}],
    [
      'dates and cancel',
      { startDate: '2026-12-20', endDate: '2026-12-27', cancel: true },
    ],
    ['cancel: false', { cancel: false }],
    [
      'a day that does not exist',
      { startDate: '2026-02-30', endDate: '2026-03-02' },
    ],
    [
      'a day with a time',
      { startDate: '2026-12-20T10:00', endDate: '2026-12-27' },
    ],
  ])('refuses %s without calling the API', async (_, args) => {
    const { calls, result } = await vacation(args)

    expect(calls).toEqual([])
    expect(result.isError).toBe(true)
  })

  it('reads the reason the API gives for refusing the dates', async () => {
    const { result } = await vacation(
      { startDate: '2026-12-27', endDate: '2026-12-20' },
      {
        set: Effect.fail(
          new ApiRefusedError({
            statusCode: 400,
            message: 'End date must be after start date',
          })
        ),
      }
    )

    expect(result).toEqual({
      isError: true,
      text: 'End date must be after start date',
    })
  })

  it.each([
    [404, 'Lily could not find your vacation.'],
    [403, 'Lily refused to change your vacation, so it stays as it was.'],
  ])('answers an API %i on a set with its own text', async (status, text) => {
    const { result } = await vacation(
      { startDate: '2026-12-20', endDate: '2026-12-27' },
      { set: apiFailure(status, 'PUT') }
    )

    expect(result).toEqual({ isError: true, text })
  })

  it('answers an API 403 on a cancel with the refusal', async () => {
    const { result } = await vacation(
      { cancel: true },
      { cancel: apiFailure(403, 'DELETE') }
    )

    expect(result).toEqual({
      isError: true,
      text: 'Lily refused to change your vacation, so it stays as it was.',
    })
  })
})
