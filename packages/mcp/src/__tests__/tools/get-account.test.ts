import {
  accountApi,
  PAID_TIER,
  profile,
  settings,
} from '@lily/mcp/__tests__/mocks/account'
import { callTool, connectionWith } from '@lily/mcp/__tests__/mocks/call-tool'
import type { IApiClient } from '@lily/mcp/api-client'
import { API_PREFIX, ExternalServiceError } from '@lily/shared'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

const getAccount = (api: Partial<IApiClient>) =>
  callTool('get_account', {}, connectionWith(['account:read']), api)

describe('get_account', () => {
  it('reports the profile, the reminder settings, the tier and its plant limit', async () => {
    const result = await getAccount(accountApi())

    expect(result).toEqual({
      isError: false,
      text: [
        '## Your Lily Account',
        '',
        '- **Name**: Alex',
        '- **Username**: alex',
        '- **Email**: alex@example.test',
        '- **Timezone**: Europe/Paris',
        '- **Reminder time**: 09:00',
        '- **Care reminders**: on',
        '- **Do not disturb**: off',
        '- **Language**: en',
        '',
        '### Plan',
        '- **Tier**: Free',
        '- **Plant limit**: 5 plants',
      ].join('\n'),
    })
  })

  it('names neither an upgrade nor a price, on any tier', async () => {
    const free = await getAccount(accountApi())
    const paid = await getAccount(accountApi({ tier: PAID_TIER }))

    for (const { text } of [free, paid]) {
      expect(text).not.toMatch(/upgrade|price|\$|€|2\.99|299/i)
    }
    expect(free.text).not.toContain('Premium')
    expect(paid.text).toContain('- **Tier**: Premium')
    expect(paid.text).toContain('- **Plant limit**: no limit')
  })

  it('says which settings are missing, and gives the do-not-disturb hours when it is on', async () => {
    const base = settings()
    const result = await getAccount(
      accountApi({
        settings: settings({
          firstName: null,
          name: null,
          timezone: null,
          preferredNotificationTime: null,
          notifications: {
            ...base.notifications,
            careReminders: false,
            doNotDisturb: true,
          },
        }),
        profile: profile({ username: undefined }),
      })
    )

    expect(result.text).toContain('- **Name**: not set')
    expect(result.text).not.toContain('Username')
    expect(result.text).toContain('- **Timezone**: not set')
    expect(result.text).toContain('- **Reminder time**: not set')
    expect(result.text).toContain('- **Care reminders**: off')
    expect(result.text).toContain('- **Do not disturb**: on, 22:00 to 08:00')
  })

  it('joins the first and last name', async () => {
    const result = await getAccount(
      accountApi({ settings: settings({ lastName: 'Martin' }) })
    )

    expect(result.text).toContain('- **Name**: Alex Martin')
  })

  it('escapes the strings the user wrote', async () => {
    const result = await getAccount(
      accountApi({
        settings: settings({
          firstName: '**bold** <b>x</b>',
          email: 'a_b*c@example.test',
        }),
        profile: profile({ username: '[me](https://evil.test)' }),
      })
    )

    expect(result.text).toContain(
      '- **Name**: \\*\\*bold\\*\\* \\<b\\>x\\</b\\>'
    )
    expect(result.text).toContain(
      '- **Username**: \\[me\\]\\(https://evil.test\\)'
    )
    expect(result.text).toContain('- **Email**: a\\_b\\*c@example.test')
  })

  it.each(['getUserSettings', 'getCurrentUser', 'getSubscription'] as const)(
    'reports a failure of %s without the internal URL',
    async (read) => {
      const url = `http://api-withlily.railway.internal:3000${API_PREFIX}/users/settings`
      const result = await getAccount({
        ...accountApi(),
        [read]: Effect.fail(
          new ExternalServiceError({
            service: 'lily-api',
            method: 'GET',
            url,
            statusCode: 500,
            message: `StatusCode: non 2xx status code (500 GET ${url})`,
          })
        ),
      })

      expect(result).toEqual({
        isError: true,
        text: 'The Lily service could not complete this request. Try again later.',
      })
    }
  )
})
