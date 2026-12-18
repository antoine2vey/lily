import tsconfigPaths from 'vite-tsconfig-paths'
import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    // Per package: the shared workspace-root default races under parallel runs
    fsModuleCachePath: 'node_modules/.vitest-cache',
    globals: true,
    environment: 'node',
    include: ['src/__tests__/**/*.test.ts'],
    exclude: [...configDefaults.exclude, 'src/__tests__/integration/**'],
    // Each file runs in a VM context of its own on a worker thread. With a
    // process per file, importing was four fifths of the run.
    pool: 'vmThreads',
    env: {
      MCP_SERVER_URL: 'http://localhost:3001',
    },
  },
})
