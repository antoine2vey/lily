import { CARE_TASK_UNDO_TIMEOUT_MS } from '@lily/shared'
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { UndoButton } from '@/screens/care/components/UndoButton'

const WIDTH = 100
const HEIGHT = 40
const RADIUS = 8
const PERIMETER = 2 * (WIDTH + HEIGHT) - 8 * RADIUS + 2 * Math.PI * RADIUS

/** The dash offset of the ring right after it lays out: 0 is full, the perimeter is empty. */
const ringOffsetAfterLayout = (startedAt?: number) => {
  const { UNSAFE_root } = render(
    <UndoButton onUndo={jest.fn()} startedAt={startedAt} />
  )
  screen.getByText('Undo ?')
  const [box] = UNSAFE_root.findAll(
    (node) => typeof node.props.onLayout === 'function'
  )
  if (!box) throw new Error('undo button did not render')
  act(() => {
    fireEvent(box, 'layout', {
      nativeEvent: { layout: { width: WIDTH, height: HEIGHT } },
    })
  })
  const [ring] = UNSAFE_root.findAll(
    (node) =>
      node.props.strokeDasharray === PERIMETER &&
      typeof node.props.strokeDashoffset === 'number'
  )
  if (!ring) throw new Error('ring did not render')
  return Number(ring.props.strokeDashoffset)
}

describe('UndoButton', () => {
  beforeEach(() =>
    jest.useFakeTimers({ now: new Date('2026-06-10T08:00:00Z') })
  )
  afterEach(() => jest.useRealTimers())

  it('starts the ring from full for a new countdown', () => {
    expect(ringOffsetAfterLayout(Date.now())).toBeLessThan(2)
  })

  it('resumes the ring from the time left when it mounts mid-countdown', () => {
    const offset = ringOffsetAfterLayout(
      Date.now() - CARE_TASK_UNDO_TIMEOUT_MS / 2
    )

    expect(offset).toBeCloseTo(PERIMETER / 2, 0)
  })
})
