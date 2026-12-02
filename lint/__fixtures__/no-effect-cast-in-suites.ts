// Fixture for lint/no-effect-cast-in-suites.grit. scripts/test-lint-rules.sh
// checks that the rule flags exactly the lines that end in `// flag`.
import { Effect, type Layer } from 'effect'

declare const effect: Effect.Effect<number, never, unknown>
declare const BaseLive: Layer.Layer<never>

const a = effect as Effect.Effect<number, never, Layer.Success<typeof BaseLive>> // flag
const b = effect as Effect.Effect<number> // flag
const c = effect.pipe(Effect.asVoid) as Effect.Effect<void, never, never> // flag

const d = effect as unknown
const e: Effect.Effect<number, never, unknown> = effect
const f = { done: true } as const
