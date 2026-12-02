/**
 * Expo and React Native module mocks
 * Only mocks modules that are actually installed in the project
 */

// nativewind - mock to prevent CSS interop issues
jest.mock('nativewind', () => ({
  styled: (component: unknown) => component,
  useColorScheme: () => ({ colorScheme: 'light', setColorScheme: jest.fn() }),
}))

jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: jest.fn().mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file://mock-image.jpg', width: 100, height: 100 }],
  }),
  launchCameraAsync: jest.fn().mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file://mock-camera.jpg', width: 100, height: 100 }],
  }),
  requestCameraPermissionsAsync: jest
    .fn()
    .mockResolvedValue({ status: 'granted' }),
  requestMediaLibraryPermissionsAsync: jest
    .fn()
    .mockResolvedValue({ status: 'granted' }),
  MediaTypeOptions: {
    Images: 'Images',
    Videos: 'Videos',
    All: 'All',
  },
}))

jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK: 0,
  getItemAsync: jest.fn().mockResolvedValue(null),
  setItemAsync: jest.fn().mockResolvedValue(undefined),
  deleteItemAsync: jest.fn().mockResolvedValue(undefined),
}))

jest.mock('expo-notifications', () => ({
  getExpoPushTokenAsync: jest
    .fn()
    .mockResolvedValue({ data: 'mock-expo-push-token' }),
  getPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
  requestPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
  setNotificationHandler: jest.fn(),
  addNotificationReceivedListener: jest
    .fn()
    .mockReturnValue({ remove: jest.fn() }),
  addNotificationResponseReceivedListener: jest
    .fn()
    .mockReturnValue({ remove: jest.fn() }),
  scheduleNotificationAsync: jest.fn().mockResolvedValue('notification-id'),
  cancelScheduledNotificationAsync: jest.fn().mockResolvedValue(undefined),
  cancelAllScheduledNotificationsAsync: jest.fn().mockResolvedValue(undefined),
  getBadgeCountAsync: jest.fn().mockResolvedValue(0),
  setBadgeCountAsync: jest.fn().mockResolvedValue(undefined),
}))

jest.mock('expo-device', () => ({
  isDevice: false, // Tests should not attempt push registration
  brand: 'Apple',
  modelName: 'iPhone 15',
  osName: 'iOS',
  osVersion: '17.0',
}))

jest.mock('expo-constants', () => ({
  default: {
    expoConfig: {
      extra: {
        eas: {
          projectId: 'mock-project-id',
        },
      },
    },
    executionEnvironment: 'storeClient',
  },
  ExecutionEnvironment: {
    Standalone: 'standalone',
    StoreClient: 'storeClient',
    Bare: 'bare',
  },
}))

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn().mockResolvedValue(null),
  setItem: jest.fn().mockResolvedValue(undefined),
  removeItem: jest.fn().mockResolvedValue(undefined),
  clear: jest.fn().mockResolvedValue(undefined),
  getAllKeys: jest.fn().mockResolvedValue([]),
  multiGet: jest.fn().mockResolvedValue([]),
  multiSet: jest.fn().mockResolvedValue(undefined),
  multiRemove: jest.fn().mockResolvedValue(undefined),
}))

jest.mock('@react-native-community/datetimepicker', () => 'DateTimePicker')

jest.mock('@marceloterreiro/flash-calendar', () => {
  const React = require('react')
  const { View } = require('react-native')

  const Calendar = (props: Record<string, unknown>) =>
    React.createElement(View, { testID: 'flash-calendar', ...props })
  Calendar.List = (props: Record<string, unknown>) =>
    React.createElement(View, { testID: 'flash-calendar-list', ...props })

  return {
    Calendar,
    // Like the library, both read the day in the device zone.
    toDateId: (date: Date) =>
      [
        date.getFullYear(),
        `${date.getMonth() + 1}`.padStart(2, '0'),
        `${date.getDate()}`.padStart(2, '0'),
      ].join('-'),
    fromDateId: (id: string) => {
      const [year = 0, month = 1, day = 1] = id.split('-').map(Number)
      return new Date(year, month - 1, day)
    },
    useDateRange: ({
      startId,
      endId,
      onCalendarDayPress,
    }: Record<string, unknown>) => ({
      calendarActiveDateRanges: startId
        ? [{ startId, endId: endId ?? startId }]
        : [],
      onCalendarDayPress: onCalendarDayPress ?? jest.fn(),
      dateRange: { startId: startId ?? undefined, endId: endId ?? undefined },
      isDateRangeValid: Boolean(startId && endId),
      onClearDateRange: jest.fn(),
    }),
  }
})

jest.mock('@shopify/flash-list', () => {
  const { FlatList } = require('react-native')
  return {
    FlashList: FlatList,
    MasonryFlashList: FlatList,
  }
})

jest.mock('expo-linking', () => ({
  openURL: jest.fn().mockResolvedValue(undefined),
  canOpenURL: jest.fn().mockResolvedValue(true),
  createURL: jest.fn((path: string) => `lily://${path}`),
  makeUrl: jest.fn((path: string) => `lily://${path}`),
}))

jest.mock('expo-linear-gradient', () => ({
  LinearGradient: 'LinearGradient',
}))

jest.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: jest.fn().mockResolvedValue(undefined),
  hideAsync: jest.fn().mockResolvedValue(undefined),
}))

jest.mock('@shopify/react-native-skia', () => {
  const React = require('react')
  const { View } = require('react-native')

  return {
    Canvas: (props: Record<string, unknown>) =>
      React.createElement(View, { testID: 'skia-canvas', ...props }),
    Fill: () => null,
    Shader: () => null,
    Skia: {
      RuntimeEffect: {
        Make: jest.fn(() => ({})),
      },
    },
    vec: (x: number, y: number) => ({ x, y }),
  }
})
