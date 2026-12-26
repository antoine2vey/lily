import type { CareTask } from '@lily/shared'
import { careRowKey, careRows } from '@/screens/care/care-rows'

const task = (id: string, localDueDate = '2026-06-06') =>
  ({ id, localDueDate }) as unknown as CareTask

describe('careRows', () => {
  it('orders overdue, today, the plans, then the week grouped by local due day', () => {
    const rows = careRows({
      overdue: [task('o1')],
      today: [task('t1')],
      upcoming: [
        task('u1', '2026-06-06'),
        task('u2', '2026-06-07'),
        task('u3', '2026-06-06'),
      ],
      hasPlans: true,
    })

    expect(rows.map(careRowKey)).toEqual([
      'heading:overdue',
      'task:o1',
      'heading:today',
      'task:t1',
      'plans',
      'heading:upcoming',
      'day:2026-06-06',
      'task:u1',
      'task:u3',
      'day:2026-06-07',
      'task:u2',
    ])
  })

  it('marks only the first day of the week ahead, which sits under its heading', () => {
    const rows = careRows({
      overdue: [],
      today: [],
      upcoming: [task('u1', '2026-06-06'), task('u2', '2026-06-07')],
      hasPlans: false,
    })

    expect(
      rows.flatMap((row) => (row._tag === 'Day' ? [row.first] : []))
    ).toEqual([true, false])
  })

  it('leaves out the heading of an empty section and the plans when there are none', () => {
    const rows = careRows({
      overdue: [],
      today: [task('t1')],
      upcoming: [],
      hasPlans: false,
    })

    expect(rows.map(careRowKey)).toEqual(['heading:today', 'task:t1'])
  })

  it('counts the tasks of a section in its heading', () => {
    const [heading] = careRows({
      overdue: [task('o1'), task('o2')],
      today: [],
      upcoming: [],
      hasPlans: false,
    })

    expect(heading).toMatchObject({ _tag: 'Heading', count: 2 })
  })
})
