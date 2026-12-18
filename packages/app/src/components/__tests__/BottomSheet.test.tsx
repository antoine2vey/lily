import { render } from '@testing-library/react-native'
import type React from 'react'
import { Text } from 'react-native'

// Flush requestAnimationFrame synchronously so the useEffect in BottomSheet
// doesn't leak into a torn-down Jest environment (causes CI exit code 1).
jest.useFakeTimers()

// Mock the reacticx BottomSheet to avoid reanimated/gesture-handler dependencies
jest.mock('@/components/ui/templates/bottom-sheet', () => {
  const ReactMock = require('react')
  const { View: RNView } = require('react-native')

  const MockBottomSheet = ReactMock.forwardRef(
    (props: { children: React.ReactNode }, ref: React.Ref<unknown>) => {
      ReactMock.useImperativeHandle(ref, () => ({
        snapToIndex: jest.fn(),
        snapToPosition: jest.fn(),
        expand: jest.fn(),
        collapse: jest.fn(),
        close: jest.fn(),
        getCurrentIndex: jest.fn(() => 0),
      }))

      return ReactMock.createElement(
        RNView,
        { testID: 'raw-bottom-sheet' },
        props.children
      )
    }
  )

  return { BottomSheet: MockBottomSheet }
})

import { BottomSheet } from '../BottomSheet'

describe('BottomSheet', () => {
  const defaultProps = {
    visible: true,
    onClose: jest.fn(),
    children: <Text>Sheet Content</Text>,
  }

  afterEach(() => {
    // Flush any pending requestAnimationFrame / timers before teardown
    jest.runAllTimers()
  })

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('returns null when not visible', () => {
    const { toJSON } = render(<BottomSheet {...defaultProps} visible={false} />)
    expect(toJSON()).toBeNull()
  })
})
