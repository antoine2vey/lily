import { clientFor } from '@lily/mcp/api-access'
import { escapeInlineMarkdown, inlineCode } from '@lily/mcp/tools/markdown'
import { Array, Effect, Option, pipe } from 'effect'

const NOT_SET = 'not set'

const orNotSet = (value: string | null | undefined) =>
  Option.getOrElse(Option.fromNullishOr(value), () => NOT_SET)

const onOff = (on: boolean) => (on ? 'on' : 'off')

/** Names the plan and its plant limit, never a price or another plan. */
export const getAccountEffect = Effect.fn('MCP.getAccount')(function* () {
  const apiClient = yield* clientFor('get_account')
  const [settings, { tierConfig }] = yield* Effect.all(
    [apiClient.getUserSettings, apiClient.getSubscription],
    { concurrency: 'unbounded' }
  )

  const name = pipe(
    Array.getSomes([
      Option.fromNullishOr(settings.firstName),
      Option.fromNullishOr(settings.lastName),
    ]),
    Array.match({
      onEmpty: () => NOT_SET,
      onNonEmpty: (parts) => escapeInlineMarkdown(Array.join(parts, ' ')),
    })
  )
  // `settings.name` is the username, the handle others see in Lily.
  const username = Option.match(Option.fromNullishOr(settings.name), {
    onNone: () => NOT_SET,
    onSome: inlineCode,
  })
  const { notifications } = settings
  const doNotDisturb = notifications.doNotDisturb
    ? `on, ${notifications.doNotDisturbStart} to ${notifications.doNotDisturbEnd}`
    : 'off'
  const plantLimit = Option.match(Option.fromNullishOr(tierConfig.maxPlants), {
    onNone: () => 'no limit',
    onSome: (max) => `${max} plants`,
  })

  return {
    text: Array.join(
      [
        '## Your Lily Account',
        '',
        `- **Name**: ${name}`,
        `- **Username**: ${username}`,
        `- **Email**: ${inlineCode(settings.email)}`,
        `- **Timezone**: ${orNotSet(settings.timezone)}`,
        `- **Reminder time**: ${escapeInlineMarkdown(orNotSet(settings.preferredNotificationTime))}`,
        `- **Care reminders**: ${onOff(notifications.careReminders)}`,
        `- **Do not disturb**: ${doNotDisturb}`,
        `- **Language**: ${settings.language}`,
        '',
        '### Plan',
        `- **Tier**: ${escapeInlineMarkdown(tierConfig.name)}`,
        `- **Plant limit**: ${plantLimit}`,
      ],
      '\n'
    ),
  }
})
