// Provide EXPO_PUBLIC_* env vars that client.tsx reads at module scope.
// Expo's Metro bundler loads .env automatically, but Jest does not.
process.env.EXPO_PUBLIC_API_URL =
  process.env.EXPO_PUBLIC_API_URL || 'http://localhost:3000'

module.exports = {
  preset: 'jest-expo',
  // jest-expo forces one worker under Turbo (TURBO_HASH). CI runs the tests on
  // a runner of their own, where this suite is most of the work, so it takes
  // every core there. The two far-zone reruns share the cores.
  maxWorkers: process.env.CI && !process.env.JEST_FAR_ZONE ? '100%' : '50%',
  // A test that passes only after another one fails here on some seed. Jest
  // prints the seed; rerun with `--seed=<n>` to get the same order.
  randomize: true,
  showSeed: true,
  // In the package, where CI can save it from one run to the next. Jest
  // otherwise writes the transforms of React Native and Expo to the temp dir,
  // and a cold run spends a third of its time on them.
  cacheDirectory: '<rootDir>/node_modules/.cache/jest',
  // Call counts start at zero in every test. Implementations are kept.
  clearMocks: true,
  // Reanimated 4.7 / worklets 0.13 ship `.native.ts` files that need the
  // native TurboModule; their resolver routes Jest to the JS mock variants.
  resolver: 'react-native-reanimated/jest/resolver.js',
  // A broken Homebrew watchman aborts the crawl before any test runs; the node
  // crawler is what CI uses anyway.
  watchman: false,
  // RNGH 3 detectors call into the native module on mount; this mocks it.
  setupFiles: ['react-native-gesture-handler/jestSetup'],
  setupFilesAfterEnv: ['./src/__tests__/setup.ts'],
  // Reruns the care-day screens in two far zones. It hangs off the config and
  // not the `test` script, because the app fingerprint hashes the scripts of
  // package.json and a new fingerprint cuts installed builds off from OTAs.
  globalTeardown: './jest.far-zones.js',
  testMatch: ['**/__tests__/**/*.test.ts', '**/__tests__/**/*.test.tsx'],
  transformIgnorePatterns: [
    'node_modules/(?!\\.bun|((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@unimodules/.*|unimodules|sentry-expo|native-base|react-native-svg|effect|@effect|nativewind|react-native-css-interop|msgpackr|@ronradtke/react-native-markdown-display|markdown-it|intl-messageformat|@formatjs/.*|ai|@ai-sdk/.*|@workflow/.*)',
  ],
  moduleNameMapper: {
    '^src/(.*)$': '<rootDir>/src/$1',
    '^msgpackr$': '<rootDir>/src/__tests__/mocks/msgpackr.ts',
    '^react-native-purchases$':
      '<rootDir>/src/__tests__/mocks/react-native-purchases.ts',
    '^@ronradtke/react-native-markdown-display$':
      '<rootDir>/src/__tests__/mocks/react-native-markdown-display.tsx',
    '^@callstack/liquid-glass$':
      '<rootDir>/src/__tests__/mocks/liquid-glass.ts',
  },
  collectCoverageFrom: [
    'src/**/*.{ts,tsx}',
    '!src/**/*.d.ts',
    '!src/**/__tests__/**',
  ],
}
