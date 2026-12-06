import { readdirSync, readFileSync } from 'node:fs'
import { Array, String } from 'effect'
import tsconfigPaths from 'vite-tsconfig-paths'
import { configDefaults, defineConfig } from 'vitest/config'

const TESTS = 'src/__tests__'
const UNIT_TESTS = `${TESTS}/**/*.test.ts`
const INTEGRATION_TESTS = `${TESTS}/integration/**`

// A file that replaces a module or a global changes what the files after it
// in the same worker load. `setup.ts` gives a file new source modules and real
// timers, but it cannot undo these, so each such file gets a worker of its own.
const REPLACES_A_MODULE_OR_GLOBAL =
  /\bvi\.(mock|doMock|hoisted|resetModules|stubGlobal|stubEnv)\(|\b(globalThis|process\.env)\.\w+\s*=[^=]/

const ownWorker = Array.filter(
  Array.map(
    Array.filter(
      readdirSync(`${import.meta.dirname}/${TESTS}`, {
        recursive: true,
        encoding: 'utf8',
      }),
      (file) =>
        String.endsWith('.test.ts')(file) &&
        !String.startsWith('integration/')(file)
    ),
    (file) => `${TESTS}/${file}`
  ),
  (file) =>
    REPLACES_A_MODULE_OR_GLOBAL.test(
      readFileSync(`${import.meta.dirname}/${file}`, 'utf8')
    )
)

export const base = defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    // Per package: the shared workspace-root default races under parallel runs
    fsModuleCachePath: 'node_modules/.vitest-cache',
    globals: true,
    environment: 'node',
    setupFiles: [`./${TESTS}/setup.ts`],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: [
        'node_modules/',
        'dist/',
        '**/*.test.ts',
        '**/*.d.ts',
        '**/*.config.*',
        'src/test-utils/**',
      ],
    },
  },
})

// `base` names no files, because a project adds its `include` to the one it
// extends.
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    projects: [
      {
        extends: true,
        test: {
          name: 'shared worker',
          include: [UNIT_TESTS],
          exclude: [...configDefaults.exclude, INTEGRATION_TESTS, ...ownWorker],
          // Importing the packages again for each file was two thirds of the
          // run. A worker imports them once, for every file it runs.
          isolate: false,
        },
      },
      {
        extends: true,
        test: { name: 'own worker', include: ownWorker },
      },
    ],
  },
})
