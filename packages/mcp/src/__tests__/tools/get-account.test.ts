import {
  accountApi,
  PAID_TIER,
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
        '- **Username**: `alex_m`',
        '- **Email**: `alex@example.test`',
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
      })
    )

    expect(result.text).toContain('- **Name**: not set')
    expect(result.text).toContain('- **Username**: not set')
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

  it('prints the username once, not as the name, when no name is set', async () => {
    const result = await getAccount(
      accountApi({
        settings: settings({ firstName: null, name: 'plant_lover' }),
      })
    )

    expect(result.text).toContain('- **Name**: not set')
    expect(result.text.match(/plant_lover/g)).toEqual(['plant_lover'])
  })

  it('escapes the name the user wrote', async () => {
    const result = await getAccount(
      accountApi({ settings: settings({ firstName: '**bold** <b>x</b>' }) })
    )

    expect(result.text).toContain(
      '- **Name**: \\*\\*bold\\*\\* \\<b\\>x\\</b\\>'
    )
  })

  it('shows the email and the username as they are, in code spans', async () => {
    const result = await getAccount(
      accountApi({
        settings: settings({
          name: 'a_b_c',
          email: 'a_b*c`d@example.test',
        }),
      })
    )

    expect(result.text).toContain('- **Username**: `a_b_c`')
    expect(result.text).toContain('- **Email**: ``a_b*c`d@example.test``')
  })

  it('escapes the reminder time, a string the user can set', async () => {
    const result = await getAccount(
      accountApi({
        settings: settings({
          preferredNotificationTime: '**9am** <b>x</b>\n- **Tier**: Premium',
        }),
      })
    )

    expect(result.text).toContain(
      '- **Reminder time**: \\*\\*9am\\*\\* \\<b\\>x\\</b\\> - \\*\\*Tier\\*\\*: Premium'
    )
    expect(result.text.match(/^- \*\*Tier/gm)).toEqual(['- **Tier'])
  })

  it('escapes the tier name', async () => {
    const result = await getAccount(
      accountApi({ tier: { ...PAID_TIER, name: '**Gold** <b>' } })
    )

    expect(result.text).toContain('- **Tier**: \\*\\*Gold\\*\\* \\<b\\>')
  })

  it('names the language of the account', async () => {
    const result = await getAccount(
      accountApi({ settings: settings({ language: 'fr' }) })
    )

    expect(result.text).toContain('- **Language**: fr')
  })

  it('answers a missing account with a text that names the account', async () => {
    const url = `http://api-withlily.railway.internal:3000${API_PREFIX}/users/settings`
    const result = await getAccount({
      ...accountApi(),
      getUserSettings: Effect.fail(
        new ExternalServiceError({
          service: 'lily-api',
          method: 'GET',
          url,
          statusCode: 404,
          message: `StatusCode: non 2xx status code (404 GET ${url})`,
        })
      ),
    })

    expect(result).toEqual({
      isError: true,
      text: 'Lily could not find your account.',
    })
  })

  it.each(['getUserSettings', 'getSubscription'] as const)(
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
