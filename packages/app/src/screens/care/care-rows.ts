import type { CareTask } from '@lily/shared'
import { Array, Data, pipe, Record } from 'effect'

export type TaskSection = 'overdue' | 'today' | 'upcoming'

/**
 * One row of the care list. The list is virtualized, so a section is a
 * heading row followed by one row per task instead of a nested view: only
 * the rows on screen mount, whatever the number of tasks.
 */
export type CareRow = Data.TaggedEnum<{
  Heading: { readonly section: TaskSection; readonly count: number }
  /** `first` is the day right under the week-ahead heading, which has no top gap. */
  Day: { readonly dayKey: string; readonly first: boolean }
  Task: { readonly task: CareTask; readonly section: TaskSection }
  Plans: {}
}>
export const CareRow = Data.taggedEnum<CareRow>()

export const careRowKey = CareRow.$match({
  Heading: ({ section }) => `heading:${section}`,
  Day: ({ dayKey }) => `day:${dayKey}`,
  Task: ({ task }) => `task:${task.id}`,
  Plans: () => 'plans',
})

const section = (
  name: TaskSection,
  tasks: ReadonlyArray<CareTask>
): ReadonlyArray<CareRow> =>
  Array.isReadonlyArrayNonEmpty(tasks)
    ? [
        CareRow.Heading({ section: name, count: tasks.length }),
        ...Array.map(tasks, (task) => CareRow.Task({ task, section: name })),
      ]
    : []

/**
 * The rows in the order the screen shows them: overdue, today, the plans,
 * then the week ahead grouped under the API's local due day (YYYY-MM-DD in
 * the user's timezone), so a task sits under the weekday the server put it
 * in.
 */
export const careRows = (input: {
  readonly overdue: ReadonlyArray<CareTask>
  readonly today: ReadonlyArray<CareTask>
  readonly upcoming: ReadonlyArray<CareTask>
  readonly hasPlans: boolean
}): ReadonlyArray<CareRow> => [
  ...section('overdue', input.overdue),
  ...section('today', input.today),
  ...(input.hasPlans ? [CareRow.Plans()] : []),
  ...(Array.isReadonlyArrayNonEmpty(input.upcoming)
    ? [
        CareRow.Heading({ section: 'upcoming', count: input.upcoming.length }),
        ...pipe(
          input.upcoming,
          Array.groupBy((task) => task.localDueDate),
          Record.toEntries,
          Array.flatMap(
            ([dayKey, tasks], i): ReadonlyArray<CareRow> => [
              CareRow.Day({ dayKey, first: i === 0 }),
              ...Array.map(tasks, (task) =>
                CareRow.Task({ task, section: 'upcoming' })
              ),
            ]
          )
        ),
      ]
    : []),
]
