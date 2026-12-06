import { clientFor } from '@lily/mcp/api-access'
import type {
  ReminderSettings,
  ReminderSettingsUpdate,
} from '@lily/mcp/api-client'
import { escapeInlineMarkdown } from '@lily/mcp/tools/markdown'
import { Array, Effect, Option, Struct } from 'effect'

const onOff = (on: boolean) => (on ? 'on' : 'off')

type Notifications = NonNullable<ReminderSettings['notifications']>

/** Each setting the API answers with, as one line. */
const changedLines = (settings: ReminderSettings): ReadonlyArray<string> => {
  const notifications = Option.getOrElse(
    Option.fromUndefinedOr(settings.notifications),
    (): Notifications => ({})
  )
  return Array.getSomes([
    Option.map(
      Option.fromUndefinedOr(notifications.careReminders),
      (on) => `Care reminders: ${onOff(on)}`
    ),
    Option.map(
      Option.fromUndefinedOr(settings.preferredNotificationTime),
      (time) =>
        `Reminder time: ${escapeInlineMarkdown(Option.getOrElse(Option.fromNullOr(time), () => 'not set'))}`
    ),
    Option.map(
      Option.fromUndefinedOr(notifications.doNotDisturb),
      (on) => `Do not disturb: ${onOff(on)}`
    ),
    Option.map(
      Option.fromUndefinedOr(notifications.doNotDisturbStart),
      (time) => `Quiet hours start: ${escapeInlineMarkdown(time)}`
    ),
    Option.map(
      Option.fromUndefinedOr(notifications.doNotDisturbEnd),
      (time) => `Quiet hours end: ${escapeInlineMarkdown(time)}`
    ),
  ])
}

interface ReminderParams {
  readonly careReminders?: boolean
  readonly reminderTime?: string
  readonly doNotDisturb?: boolean
  readonly doNotDisturbStart?: string
  readonly doNotDisturbEnd?: string
}

/**
 * Sends only the keys the user asked to change. The tool's schema leaves out
 * every key it was not given.
 */
const requestOf = ({
  reminderTime,
  ...notifications
}: ReminderParams): ReminderSettingsUpdate => ({
  ...(Array.isReadonlyArrayEmpty(Struct.keys(notifications))
    ? {}
    : { notifications }),
  ...Option.match(Option.fromUndefinedOr(reminderTime), {
    onNone: () => ({}),
    onSome: (time) => ({ preferredNotificationTime: time }),
  }),
})

export const updateRemindersEffect = Effect.fn('MCP.updateReminders')(
  function* (params: ReminderParams) {
    const apiClient = yield* clientFor('update_reminders')
    const settings = yield* apiClient.updateReminders(requestOf(params))

    return {
      text: Array.match(changedLines(settings), {
        onEmpty: () => 'Lily saved your reminder settings.',
        onNonEmpty: (lines) =>
          `Lily saved your reminder settings.\n\n${Array.join(
            Array.map(lines, (line) => `- ${line}`),
            '\n'
          )}`,
      }),
    }
  }
)
