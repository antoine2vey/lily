import { clientFor } from '@lily/mcp/api-access'
import { escapeInlineMarkdown, inlineCode } from '@lily/mcp/tools/markdown'
import type { CareLogHistoryItem, RecentActivity } from '@lily/shared/care-log'
import { Array, Effect, Option, pipe } from 'effect'

const DEFAULT_LIMIT = 20

const notesSuffix = (notes: string | undefined) =>
  pipe(
    Option.fromNullishOr(notes),
    Option.map((text) => ` — ${escapeInlineMarkdown(text)}`),
    Option.getOrElse(() => '')
  )

const logLine = (log: CareLogHistoryItem) => {
  const by = pipe(
    Option.fromNullishOr(log.performedBy),
    Option.flatMap((performer) => Option.fromNullishOr(performer.name)),
    Option.map((username) => ` by ${inlineCode(username)}`),
    Option.getOrElse(() => '')
  )
  return `- ${log.careDay}: ${log.type}${by}${notesSuffix(log.notes)} (log ID: ${log.id})`
}

const activityLine = (activity: RecentActivity) =>
  `- ${activity.careDay}: ${activity.type} · **${escapeInlineMarkdown(activity.plantName)}** (ID: ${activity.plantId})${notesSuffix(activity.notes)} (log ID: ${activity.id})`

const NO_PLANT_CARE = 'No care has been logged for this plant yet.'

// The recent list reads `plants.user_id`, which a Canopy plant leaves empty.
const CANOPY_NOTE =
  'Care on a plant shared in a Canopy is listed only when you ask with its plantId.'

/** Each line shows the care day the API stores, in the plant's care timezone. */
export const getCareHistoryEffect = Effect.fn('MCP.getCareHistory')(
  function* (params: { plantId?: string; limit?: number }) {
    const apiClient = yield* clientFor('get_care_history')
    const limit = String(
      Option.getOrElse(Option.fromNullishOr(params.limit), () => DEFAULT_LIMIT)
    )

    return yield* Option.match(Option.fromNullishOr(params.plantId), {
      onSome: (plantId) =>
        Effect.map(apiClient.getCareLogs(plantId, { limit }), (page) => ({
          text: Array.match(page.items, {
            onEmpty: () => NO_PLANT_CARE,
            onNonEmpty: (logs) =>
              `## Care History (${Array.length(logs)} of ${page.total})\n\n${Array.join(Array.map(logs, logLine), '\n')}`,
          }),
        })),
      onNone: () =>
        Effect.map(apiClient.getRecentActivities({ limit }), ({ items }) => ({
          text: Array.match(items, {
            onEmpty: () =>
              `No care has been logged on your own plants yet. ${CANOPY_NOTE}`,
            onNonEmpty: (activities) =>
              `## Recent Care on Your Own Plants (${Array.length(activities)})\n\n${Array.join(Array.map(activities, activityLine), '\n')}\n\n${CANOPY_NOTE}`,
          }),
        })),
    })
  }
)
