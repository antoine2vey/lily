import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Subprocess } from 'bun'
import { Array, Option, pipe, String as Str } from 'effect'

const CHROME =
  process.env.CHROME_PATH ??
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
// The first launch on a fresh CI runner pages the Chrome binary in from a cold disk. On 24 runners, right after the
// web build, it took 0.4 to 11.1 s, longer as the disk's IO pressure rose. The second launch took under 0.5 s.
const STARTUP_MS = 60_000
const TAIL_LINES = 20
const LISTENING = /DevTools listening on ws:\/\/\S+:(\d+)\//

export interface Chrome {
  readonly port: string
  readonly close: () => Promise<void>
}

interface Running {
  readonly proc: Subprocess<'ignore', 'ignore', 'pipe'>
  readonly profile: string
}

const removeProfile = (profile: string) =>
  rmSync(profile, { recursive: true, force: true, maxRetries: 3 })

// The group is gone (ESRCH), or on macOS holds only exited processes (EPERM).
const GROUP_GONE = new Set(['ESRCH', 'EPERM'])

const signalGroup = (proc: Running['proc'], signal: NodeJS.Signals) => {
  try {
    process.kill(-proc.pid, signal)
  } catch (error) {
    if (!GROUP_GONE.has((error as NodeJS.ErrnoException).code ?? ''))
      throw error
  }
}

const running = new Set<Running>()
process.once('exit', () => {
  for (const { proc, profile } of running) {
    signalGroup(proc, 'SIGKILL')
    removeProfile(profile)
  }
})
// Chrome is detached from the script's process group, so these signals stop it only through the exit hook.
for (const [signal, code] of [
  ['SIGHUP', 129],
  ['SIGINT', 130],
  ['SIGTERM', 143],
] as const)
  process.once(signal, () => process.exit(code))

const spawn = (profile: string, flags: ReadonlyArray<string>) => {
  try {
    return Bun.spawn(
      [
        CHROME,
        '--headless=new',
        '--remote-debugging-port=0',
        `--user-data-dir=${profile}`,
        '--use-mock-keychain',
        '--password-store=basic',
        '--no-first-run',
        ...flags,
        'about:blank',
      ],
      { stdout: 'ignore', stderr: 'pipe', detached: true }
    )
  } catch (error) {
    removeProfile(profile)
    throw error
  }
}

const delay = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms).unref())

// Resolves once Chrome listens for DevTools. Rejects with the tail of its stderr as soon as it exits, or after
// STARTUP_MS. close() or the script's exit stops Chrome and deletes its profile.
export const launchChrome = async (
  flags: ReadonlyArray<string> = []
): Promise<Chrome> => {
  const profile = mkdtempSync(join(tmpdir(), 'lily-chrome-'))
  const proc = spawn(profile, flags)
  const entry: Running = { proc, profile }
  running.add(entry)
  const close = async () => {
    if (!running.delete(entry)) return
    // On Linux Chrome takes 5 s to exit on SIGTERM, and the profile it would save is deleted here anyway. The signal
    // goes to the whole group, because a helper that outlives the browser can recreate the profile directory.
    signalGroup(proc, 'SIGKILL')
    await proc.exited
    removeProfile(profile)
  }

  const tail: Array<string> = []
  let onLine = (_line: string) => {}
  // Chrome blocks once the pipe fills, so stderr is read for as long as Chrome runs.
  const drained = (async () => {
    const decoder = new TextDecoder()
    let partial = ''
    for await (const chunk of proc.stderr) {
      const lines = Str.split(
        partial + decoder.decode(chunk, { stream: true }),
        '\n'
      )
      partial = lines.pop() ?? ''
      for (const line of lines) {
        tail.push(line)
        if (tail.length > TAIL_LINES) tail.shift()
        onLine(line)
      }
    }
    if (partial !== '') tail.push(partial)
  })()

  const port = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(
      () =>
        reject(`Chrome opened no debugging port within ${STARTUP_MS / 1000} s`),
      STARTUP_MS
    )
    onLine = (line) =>
      pipe(
        line,
        Str.match(LISTENING),
        Option.flatMap((match) => Array.get(match, 1)),
        Option.map((found) => {
          clearTimeout(timer)
          resolve(found)
        })
      )
    void proc.exited.then(async (code) => {
      clearTimeout(timer)
      // Chrome's helper processes inherit stderr and hold it open for seconds after the browser exits.
      await Promise.race([drained, delay(1000)])
      reject(
        `Chrome exited with ${proc.signalCode ?? `code ${code}`} before it opened a debugging port`
      )
    })
  })

  try {
    return { port: await port, close }
  } catch (reason) {
    await close()
    throw new Error(
      `${reason}. ${CHROME} wrote to stderr:\n${tail.length === 0 ? '(nothing)' : Array.join(tail, '\n')}`
    )
  }
}

const CLOCK_RAN = 'Emulation.virtualTimeBudgetExpired'
// Chrome runs the page clock ahead in milliseconds, and only waits on the requests the page sends meanwhile.
const CLOCK_LIMIT_MS = 60_000
// Work that is neither a timer nor a request, such as a storage or worker round trip, takes real time however far
// the clock runs. It gets this long.
const OFF_CLOCK_MS = 100

// Puts the page on Chrome's virtual time, where its clock runs only when the script says so. run() takes the clock
// a span ahead in place of waiting that long. Every timer due in the span fires, in order, and the clock stops
// while a request is in flight, so what a wait of that length would have seen has happened. No idle period comes
// on this clock: an idle callback runs when its timeout does, and one without a timeout at once. After a run the
// clock stands still, so no timer fires between two steps of a script.
export const pageClock = (
  send: <T>(method: string, params?: object) => Promise<T>
) => {
  let onRan = () => {}
  const now = async () =>
    (
      await send<{ result: { value: number } }>('Runtime.evaluate', {
        expression: 'performance.now()',
        returnByValue: true,
      })
    ).result.value
  return {
    // Takes the method of every message Chrome sends.
    onMessage: (method: string | undefined) => {
      if (method === CLOCK_RAN) onRan()
    },
    run: async (ms: number) => {
      const before = await now()
      const ran = new Promise<true>((resolve) => {
        onRan = () => resolve(true)
      })
      await send('Emulation.setVirtualTimePolicy', {
        policy: 'pauseIfNetworkFetchesPending',
        budget: ms,
      })
      if (!(await Promise.race([ran, delay(CLOCK_LIMIT_MS)])))
        throw new Error(
          `the page clock did not run ${ms} ms within ${CLOCK_LIMIT_MS} ms, so a request never finished`
        )
      // Chrome leaves the policy at pause, under which a navigation never finishes. Without a budget this one
      // keeps the clock still and lets the page load.
      await send('Emulation.setVirtualTimePolicy', {
        policy: 'pauseIfNetworkFetchesPending',
      })
      // performance.now() is rounded, so a clock that ran the whole span can read a fraction short of it.
      const elapsed = Math.ceil((await now()) - before)
      if (elapsed < ms)
        throw new Error(
          `the page clock ran ${elapsed} ms of the ${ms} asked, so Chrome's virtual time no longer works as pageClock expects`
        )
      await delay(OFF_CLOCK_MS)
    },
  }
}
