import { beforeEach, expect, vi } from 'vitest'

// Both vitest configs load this file, so the integration shards fail on Node too
expect(
  process.versions.bun,
  'the api tests run on Bun, the runtime production runs on (bun --bun vitest run)'
).toBeDefined()

// The files of the `shared worker` project run one after another in the same
// worker. Each starts with its own copy of every source module and with real
// timers, as a file with a worker of its own does.
vi.resetModules()
vi.useRealTimers()

beforeEach(() => {
  vi.clearAllMocks()
})
