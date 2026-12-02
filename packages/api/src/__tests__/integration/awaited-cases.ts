import { afterEach, type TestAPI, type TestFunction, TestRunner } from 'vitest'

// A body that ran past its timeout on a loaded machine can need this long.
const TO_THE_END_MS = 60_000

type Register = TestAPI['fn']

/**
 * An `it` for the suite that calls this. The body of each case is awaited to
 * its end before the next case starts. Vitest leaves the body of a case that
 * timed out running, and what it still writes can deadlock with the setup of
 * the next case, which then fails too.
 *
 * A fixture of `it.extend` does not work through it: Vitest reads the
 * fixtures a case uses from the source of its body, and sees the wrapper.
 */
export const casesAwaitedToTheirEnd = () => {
  const bodies = new Set<Promise<unknown>>()
  // Cleared before the wait, so a body that never ends fails its own case
  // and is not awaited again after each later one.
  afterEach(async () => {
    const running = [...bodies]
    bodies.clear()
    await Promise.allSettled(running)
  }, TO_THE_END_MS)

  const awaited = (
    argument: TestFunction | Parameters<Register>[1] | number | undefined
  ) =>
    typeof argument === 'function'
      ? (...context: Parameters<TestFunction>) => {
          const running = Promise.resolve(argument(...context))
          bodies.add(running)
          return running
        }
      : argument

  return TestRunner.createTaskCollector(function (
    this: ThisParameterType<Register>,
    name: string,
    first: TestFunction | Parameters<Register>[1],
    second?: TestFunction | number
  ) {
    // Vitest tells `(name, body, timeout)` from `(name, options, body)`.
    Reflect.apply(TestRunner.getCurrentSuite().test.fn, this, [
      name,
      awaited(first),
      awaited(second),
    ])
  })
}
