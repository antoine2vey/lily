import { ApiClient } from '@lily/mcp/api-client'
import { escapeInlineMarkdown } from '@lily/mcp/tools/markdown'
import { Array, Effect, Option, pipe } from 'effect'

const NOT_SET = 'not set'

const orNotSet = (value: string | null | undefined) =>
  Option.getOrElse(Option.fromNullishOr(value), () => NOT_SET)

const onOff = (on: boolean) => (on ? 'on' : 'off')

/** Names the plan and its plant limit, never a price or another plan. */
export const getAccountEffect = Effect.fn('MCP.getAccount')(function* () {
  const apiClient = yield* ApiClient
  const [settings, user, { tierConfig }] = yield* Effect.all(
    [
      apiClient.getUserSettings,
      apiClient.getCurrentUser,
      apiClient.getSubscription,
    ],
    { concurrency: 'unbounded' }
  )

  const name = pipe(
    Array.getSomes([
      Option.fromNullishOr(settings.firstName),
      Option.fromNullishOr(settings.lastName),
    ]),
    Array.match({
      onEmpty: () => orNotSet(settings.name),
      onNonEmpty: (parts) => Array.join(parts, ' '),
    })
  )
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
        `- **Name**: ${escapeInlineMarkdown(name)}`,
        ...Option.toArray(
          Option.map(
            Option.fromNullishOr(user.username),
            (username) => `- **Username**: ${escapeInlineMarkdown(username)}`
          )
        ),
        `- **Email**: ${escapeInlineMarkdown(settings.email)}`,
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
