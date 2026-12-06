import { defineConfig } from 'vitest/config'

// CI and most machines sit near UTC, where a day read in the device zone
// instead of UTC still prints right. Kiritimati (UTC+14) prints it as the next
// day, and Pago Pago (UTC-11) prints a UTC midnight as the previous day.
const FAR_ZONES = ['Pacific/Kiritimati', 'Pacific/Pago_Pago']

export default defineConfig({
  test: {
    // Per package: the shared workspace-root default races under parallel runs
    fsModuleCachePath: 'node_modules/.vitest-cache',
    globals: true,
    environment: 'node',
    include: ['src/__tests__/**/*.test.ts'],
    setupFiles: ['./src/__tests__/setup.ts'],
    // Importing the module graph again for each file was three quarters of
    // the run. A worker imports the packages once, for every file it runs.
    isolate: false,
    projects: [
      { extends: true, test: { name: 'machine zone' } },
      ...FAR_ZONES.map((zone) => ({
        extends: true as const,
        test: { name: zone, env: { TZ: zone } },
      })),
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: [
        'node_modules/',
        'dist/',
        '**/*.test.ts',
        '**/*.d.ts',
        '**/*.config.*',
      ],
    },
  },
})
