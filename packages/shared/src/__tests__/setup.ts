import { vi } from 'vitest'

// The files of a project run one after another in the same worker
// (`isolate: false`). Each starts with its own copy of every source module and
// with real timers, as a file with a worker of its own does.
vi.resetModules()
vi.useRealTimers()
