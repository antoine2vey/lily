import { afterEach, type TestAPI, type TestFunction, TestRunner } from 'vitest'

// A body that ran past its timeout on a loaded machine can need this long.
const TO_THE_END_MS = 60_000

type Options = Parameters<TestAPI['fn']>[1]

/**
 * An `it` for the suite that calls this. The body of each case is awaited to
 * its end before the next case starts. Vitest leaves the body of a case that
 * timed out running, and what it still writes can deadlock with the setup of
 * the next case, which then fails too.
 */
export const casesAwaitedToTheirEnd = () => {
  const bodies = new Set<Promise<unknown>>()
  afterEach(async () => {
    await Promise.allSettled(bodies)
    bodies.clear()
  }, TO_THE_END_MS)

  const awaited =
    (body: TestFunction): TestFunction =>
    (context) => {
      const running = Promise.resolve(body(context))
      bodies.add(running)
      return running
    }

  return TestRunner.createTaskCollector(function (
    this: ThisParameterType<TestAPI['fn']>,
    name: string,
    first: TestFunction | Options,
    second?: TestFunction | number
  ) {
    const [options, body] =
      typeof first === 'function'
        ? [typeof second === 'number' ? { timeout: second } : {}, first]
        : [first, second]
    TestRunner.getCurrentSuite().test.fn.call(
      this,
      name,
      options,
      typeof body === 'function' ? awaited(body) : undefined
    )
  })
}
