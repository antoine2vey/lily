import { apiFailure } from '@lily/mcp/__tests__/mocks/api-error'
import { callTool, connectionWith } from '@lily/mcp/__tests__/mocks/call-tool'
import type { IApiClient, ReminderSettingsUpdate } from '@lily/mcp/api-client'
import type { ReminderSettingsReply } from '@lily/shared/user'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

const remind = async (
  args: Record<string, unknown>,
  answer?: ReturnType<IApiClient['updateReminders']>
) => {
  const sent: ReminderSettingsUpdate[] = []
  const result = await callTool(
    'update_reminders',
    args,
    connectionWith(['account:write']),
    {
      updateReminders: (body) => {
        sent.push(body)
        return answer ?? Effect.succeed(body as ReminderSettingsReply)
      },
    }
  )
  return { sent, result }
}

describe('update_reminders', () => {
  it('moves the reminder time and sends no other key', async () => {
    const { sent, result } = await remind({ reminderTime: '08:30' })

    expect(sent).toEqual([{ preferredNotificationTime: '08:30' }])
    expect(result).toEqual({
      isError: false,
      text: 'Lily saved your reminder settings.\n\n- Reminder time: 08:30',
    })
  })

  it('sends the notification keys under notifications', async () => {
    const { sent, result } = await remind({
      careReminders: false,
      doNotDisturb: true,
      doNotDisturbStart: '22:00',
      doNotDisturbEnd: '07:00',
    })

    expect(sent).toEqual([
      {
        notifications: {
          careReminders: false,
          doNotDisturb: true,
          doNotDisturbStart: '22:00',
          doNotDisturbEnd: '07:00',
        },
      },
    ])
    expect(result.text).toBe(
      [
        'Lily saved your reminder settings.',
        '',
        '- Care reminders: off',
        '- Do not disturb: on',
        '- Quiet hours start: 22:00',
        '- Quiet hours end: 07:00',
      ].join('\n')
    )
  })

  it('prints what the API stored, not what was sent', async () => {
    const { result } = await remind(
      { reminderTime: '08:30' },
      Effect.succeed({ preferredNotificationTime: '09:00' })
    )

    expect(result.text).toContain('- Reminder time: 09:00')
  })

  it.each([
    ['no change at all', {}],
    ['a time without two hour digits', { reminderTime: '8:30' }],
    ['a time past midnight', { doNotDisturbEnd: '24:00' }],
  ])('refuses %s without calling the API', async (_, args) => {
    const { sent, result } = await remind(args)

    expect(sent).toEqual([])
    expect(result.isError).toBe(true)
  })

  it('drops a key the tool does not take', async () => {
    const { sent } = await remind({
      reminderTime: '08:30',
      timezone: 'Europe/Paris',
      notifications: { ads: true },
    })

    expect(sent).toEqual([{ preferredNotificationTime: '08:30' }])
  })

  it.each([
    [404, 'Lily could not find your account.'],
    [403, 'Lily refused to change your reminders, so they stay as they were.'],
  ])('answers an API %i with its own text', async (status, text) => {
    const { result } = await remind(
      { reminderTime: '08:30' },
      apiFailure(status, 'PUT')
    )

    expect(result).toEqual({ isError: true, text })
  })

  it('escapes a stored time it prints', async () => {
    const { result } = await remind(
      { reminderTime: '08:30' },
      Effect.succeed({
        preferredNotificationTime: '08:30 *now*',
        notifications: { doNotDisturbStart: '[x](y)' },
      })
    )

    expect(result.text).toContain('- Reminder time: 08:30 \\*now\\*')
    expect(result.text).toContain('- Quiet hours start: \\[x\\]\\(y\\)')
  })
})
