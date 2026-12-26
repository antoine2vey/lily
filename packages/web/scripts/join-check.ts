import { CANOPY_NAME_MAX_LENGTH } from '@lily/shared'
import { usernameProblem } from '@lily/shared/username'
import { Array, Option, Predicate } from 'effect'
import { en, type Messages } from '../src/i18n/en'
import { fr } from '../src/i18n/fr'
import { launchChrome } from './chrome'

// usage: [SHARD=k/n] bun scripts/join-check.ts [base=http://127.0.0.1:8088]
// Drives headless Chrome over CDP against the prerendered build (`preview`), in English and in French. It fails
// when the invite view that replaces the skeleton shifts the layout, moves the top edge of the card or widens the
// page, when the skeleton is not about as tall as the plain invite preview, and when the consent banner covers the
// open button. It answers the invite preview call itself, so no run reaches the API. It also serves the page once
// in pieces, and fails when the page paints before all of them are there and shifts as the rest arrives.

const [base = 'http://127.0.0.1:8088'] = process.argv.slice(2)

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const CANOPY = 'Probe canopy'
const LONG_CANOPY =
  'The Extraordinarily Overgrown Greenhouse Of Aunt Wilhelmina'
const UNBROKEN_INVITER =
  'Maximilianalexanderfitzgeraldmontgomerywolfeschlegelstein'

type Answer =
  | { readonly status: number; readonly body: unknown }
  | 'connection refused'

interface Case {
  readonly name: string
  readonly answer: Answer
  readonly heading: (t: Messages['Join']) => string
  readonly skeletonTwin?: true
  // A sweep case runs with no stored choice, on the short phones, where the banner leaves the least room, and on
  // the desktop, where a name must show whole.
  // Within a sweep, a text that wraps onto as many lines as one already measured gives the same card, so it is skipped.
  readonly sweep?: {
    readonly element: string
    readonly text: (t: Messages['Join']) => string
  }
}

// How a name wraps decides its height, more than how wide its letters are, so the sweep draws the widest letter
// in words of every length. A canopy name may hold spaces. An inviter name is a username: the invite preview
// sends `users.name`, which only the username endpoints write, so it is one unbroken word that usernameProblem
// accepts. The sweep takes both limits from @lily/shared, so it follows them.
const CANOPY_MAX = CANOPY_NAME_MAX_LENGTH
const isUsername = (name: string) => Option.isNone(usernameProblem(name))
const USERNAME_LENGTHS = Array.filter(Array.range(1, 100), (length) =>
  isUsername('W'.repeat(length))
)
const USERNAME_MAX = Math.max(...USERNAME_LENGTHS)
const INVITERS = Array.filter(
  [
    ...Array.map(USERNAME_LENGTHS, (length) => 'W'.repeat(length)),
    'M'.repeat(USERNAME_MAX),
    '_'.repeat(USERNAME_MAX),
  ],
  isUsername
)
const wide = (word: number, total: number) =>
  `${'W'.repeat(word)} `
    .repeat(total)
    .slice(0, total - 1)
    .concat('W')
const REAL_CAPITALS = [
  'MAMAN WILHELMINA WARM MAMMOTH GREENHOUSE NUMBER 22',
  'GRANDMAMA WILHELMINA MONSTERAS WOODWORK MUSHROOMS',
]
const CANOPY_SWEEP = 'main h1'
const INVITER_SWEEP = 'main p'
const sweepCase = (
  element: string,
  name: string,
  canopyName: string,
  inviterName: string
): Case => ({
  name: `invite preview, ${name}`,
  answer: { status: 200, body: { canopyName, inviterName } },
  heading: () => canopyName,
  sweep: {
    element,
    text: (t) =>
      element === CANOPY_SWEEP
        ? canopyName
        : t.invitedBy.replace('{inviter}', inviterName),
  },
})
const SWEEP: ReadonlyArray<Case> = [
  ...Array.map(Array.range(1, CANOPY_MAX), (word) =>
    sweepCase(
      CANOPY_SWEEP,
      `canopy name of W words of ${word}`,
      wide(word, CANOPY_MAX),
      'W'.repeat(USERNAME_MAX)
    )
  ),
  ...Array.map(REAL_CAPITALS, (canopyName) =>
    sweepCase(
      CANOPY_SWEEP,
      `canopy name "${canopyName}"`,
      canopyName,
      'W'.repeat(USERNAME_MAX)
    )
  ),
  ...Array.map(INVITERS, (inviter) =>
    sweepCase(
      INVITER_SWEEP,
      `inviter name of ${inviter.length} ${inviter.charAt(0)}`,
      wide(6, CANOPY_MAX),
      inviter
    )
  ),
]

const PLAIN: Case = {
  name: 'invite preview',
  answer: { status: 200, body: { canopyName: CANOPY, inviterName: 'Sam' } },
  heading: () => CANOPY,
  skeletonTwin: true,
}

const CASES: ReadonlyArray<Case> = [
  PLAIN,
  {
    name: 'invite preview, two-line canopy name',
    answer: {
      status: 200,
      body: { canopyName: 'The Greenhouse Upstairs', inviterName: 'Sam' },
    },
    heading: () => 'The Greenhouse Upstairs',
  },
  {
    name: 'invite preview, unbroken inviter name',
    answer: {
      status: 200,
      body: { canopyName: CANOPY, inviterName: UNBROKEN_INVITER },
    },
    heading: () => CANOPY,
  },
  {
    name: 'invite preview, long names',
    answer: {
      status: 200,
      body: {
        canopyName: LONG_CANOPY,
        inviterName: 'Maximiliano Alexander Fitzgerald-Montgomery',
      },
    },
    heading: () => LONG_CANOPY,
  },
  {
    name: 'expired invite',
    answer: { status: 410, body: {} },
    heading: (t) => t.expiredTitle,
  },
  {
    name: 'invalid invite',
    answer: { status: 404, body: {} },
    heading: (t) => t.invalidTitle,
  },
  {
    name: 'API error',
    answer: { status: 503, body: {} },
    heading: (t) => t.unavailableTitle,
  },
  {
    name: 'API unreachable',
    answer: 'connection refused',
    heading: (t) => t.unavailableTitle,
  },
  ...SWEEP,
]

const LOCALES = [
  { language: 'en-US', t: en.Join },
  { language: 'fr-FR', t: fr.Join },
] as const

const VIEWPORTS = [
  { name: 'mobile', width: 412, height: 823, mobile: true },
  { name: 'narrow phone', width: 390, height: 844, mobile: true },
  // The narrow phone in Safari with both toolbars showing.
  {
    name: 'narrow phone with toolbars',
    width: 390,
    height: 664,
    mobile: true,
    sweep: true,
  },
  { name: 'small phone', width: 360, height: 640, mobile: true, sweep: true },
  { name: 'desktop', width: 1350, height: 940, mobile: false, sweep: true },
] as const

// Space Grotesk loads with font-display: optional, so a visit draws either it or the fallback, and the two wrap
// text differently. Every run is measured under each.
const FONTS = [
  { name: 'fallback font', webFont: false },
  { name: 'web font', webFont: true },
] as const

// SHARD=k/n runs every nth pass from the kth, so CI spreads the four passes over runners.
const SHARD = Option.getOrElse(
  Option.fromNullishOr(process.env.SHARD),
  () => '1/1'
)
const shard = /^([1-9]\d*)\/([1-9]\d*)$/.exec(SHARD)
const PASSES = Array.filter(
  Array.flatMap(FONTS, (font) =>
    Array.map(LOCALES, (locale) => ({ font, ...locale }))
  ),
  (_, i) => shard !== null && i % Number(shard[2]) === Number(shard[1]) - 1
)
if (!Array.isReadonlyArrayNonEmpty(PASSES))
  throw new Error(
    `SHARD=${SHARD} selects none of the ${FONTS.length * LOCALES.length} passes. Use k/n with 1 <= k <= n.`
  )

const CONSENTS = ['no stored choice', 'stored choice'] as const

interface Box {
  readonly top: number
  readonly bottom: number
  readonly height: number
}

const SKELETON_FRAMES = 10

// The skeleton draws one height for every language and width. French copy and a narrow card wrap the small text
// onto as many as two more 20px lines, and the slack leaves room for two beyond that. It can be loose, because the
// card top check is the one that guards against a shift.
const SKELETON_SLACK = 80

const CORS = [
  { name: 'access-control-allow-origin', value: '*' },
  { name: 'access-control-allow-headers', value: 'content-type' },
  { name: 'access-control-allow-methods', value: 'POST' },
  { name: 'content-type', value: 'application/json' },
]

// Over a network the page arrives in pieces, and a browser paints what it has parsed. A banner that hangs from the
// bottom of the viewport then grows upward, and centred copy moves as its line fills (#628). The preview's answer
// crosses Docker's 1500-byte bridge in several packets, and whether Chrome paints between two of them is left to
// chance. So this server sends the page in pieces of PIECE_BYTES, which cut the banner, the copy and the store
// buttons, and leaves a few frames between two pieces. It passes every other request on to the preview.
const PIECE_BYTES = 256
const PIECE_PAUSE_MS = 40
const IN_PIECES = '/join/in-pieces'
const page = new Uint8Array(
  await (await fetch(`${base}/join/abc`)).arrayBuffer()
)
const CONTENT_TYPE = 'content-type'
const piecewise = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  fetch: async (request) => {
    const { pathname, search } = new URL(request.url)
    if (pathname !== IN_PIECES) {
      const passed = await fetch(`${base}${pathname}${search}`)
      return new Response(passed.body, {
        status: passed.status,
        headers: {
          [CONTENT_TYPE]: Option.getOrElse(
            Option.fromNullishOr(passed.headers.get(CONTENT_TYPE)),
            () => 'application/octet-stream'
          ),
        },
      })
    }
    return new Response(
      new ReadableStream({
        start: async (controller) => {
          for (const at of Array.range(
            0,
            Math.ceil(page.length / PIECE_BYTES) - 1
          )) {
            controller.enqueue(
              page.slice(at * PIECE_BYTES, (at + 1) * PIECE_BYTES)
            )
            await sleep(PIECE_PAUSE_MS)
          }
          controller.close()
        },
      }),
      {
        headers: {
          [CONTENT_TYPE]: 'text/html; charset=utf-8',
          'cache-control': 'no-store',
        },
      }
    )
  },
})

const JOIN_INVITE = 'packages/web/src/components/site/JoinInvite.tsx'
const FIXES = {
  font: 'The page drew another font than the run forced. Load Space Grotesk only through the font-display: optional faces in packages/web/src/styles.css, and list "Space Grotesk Fallback" next to every "Space Grotesk Variable".',
  heading:
    'The page shows the wrong invite view or language. packages/web/src/lib/canopy-invite.ts maps the preview answer to a view, and site.css shows only the prerendered copy whose data-locale matches <html lang>.',
  shift: `Give each skeleton bar in ${JOIN_INVITE} the box of the element that replaces it. When only the desktop shifts and the card moves sideways, a classic scrollbar appeared at hydration: keep scrollbar-gutter: stable on html in packages/web/src/components/site/site.css.`,
  cardTop: `Set the top offset of the card in ${JOIN_INVITE} from the viewport height alone, never from the card's own height (#265).`,
  width: `Let long names break (break-words) in ${JOIN_INVITE}, so no word widens the page.`,
  skeleton: `Resize the skeleton bars in ${JOIN_INVITE} until the skeleton card is within SKELETON_SLACK of the plain invite preview.`,
  button:
    'Render the open link to lily://join/<token> (appLink in packages/web/src/lib/canopy-invite.ts) in every invite preview.',
  desktopClamp: `Clamp the inviter line and the canopy name below sm only (sm:line-clamp-none in ${JOIN_INVITE}).`,
  pieces:
    'The page painted before all of it had arrived. Keep the rel="expect" link in the head of packages/web/src/routes/__root.tsx, and its marker after everything the join page shows.',
  banner: `Bring the open button back above the consent banner. In ${JOIN_INVITE} the button follows the canopy name, each line above it is clamped below sm and the card offset is smaller below sm. packages/web/src/components/site/site.css tightens the banner up to 480px wide. Restore whichever of these the change undid, and add no unclamped line above the button (#284, #321).`,
} as const
type Problem = keyof typeof FIXES
const problem = (kind: Problem, detail: string) => ({ kind, detail })

// Records every layout shift, and the box of the card in the first frame after the HTML has been parsed, while it
// still holds the skeleton. Frames count from that one: a page that loads slowly draws frames with no card, or
// with half of one.
const BOX = `(q=>{const e=document.querySelector(q);if(e===null)return null;const r=e.getBoundingClientRect();return {top:r.top,bottom:r.bottom,height:r.height}})`
const PROBE = `window.joinFrames=0;(function count(){if(window.joinSkeleton===undefined&&document.readyState!=='loading'){const box=${BOX}('main > div');if(box!==null)window.joinSkeleton=box}if(window.joinSkeleton!==undefined)window.joinFrames++;requestAnimationFrame(count)})();window.joinShifts=[];new PerformanceObserver(l=>{for(const e of l.getEntries())window.joinShifts.push(e.value)}).observe({type:'layout-shift',buffered:true})`
const TWO_FRAMES = `new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))`

// A tab draws frames only while it is the visible tab of its browser, and every run waits on frames and on real
// time. So each viewport of a pass gets a Chrome of its own, and BROWSERS of them run side by side. A CI runner has
// four processors, and a Chrome that waits for one draws its first frames late.
const BROWSERS = 3
const measure = async (
  { font, language, t }: (typeof PASSES)[number],
  viewport: (typeof VIEWPORTS)[number]
) => {
  const report: Array<string> = []
  const found = new Set<Problem>()
  let failed = false
  const chrome = await launchChrome()
  const target = (await (
    await fetch(`http://127.0.0.1:${chrome.port}/json/new?about:blank`, {
      method: 'PUT',
    })
  ).json()) as { webSocketDebuggerUrl: string }
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve) => socket.addEventListener('open', resolve))

  let nextId = 0
  const pending = new Map<number, (result: unknown) => void>()
  let answer: Answer = 'connection refused'
  const send = <T>(method: string, params: object = {}): Promise<T> =>
    new Promise((resolve) => {
      const id = ++nextId
      pending.set(id, (result) => resolve(result as T))
      socket.send(JSON.stringify({ id, method, params }))
    })

  const evaluate = async <T>(expression: string): Promise<T> =>
    (
      await send<{ result: { value: T } }>('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
      })
    ).result.value

  const until = async (what: string, expression: string) => {
    for (let i = 0; i < 100; i++) {
      if (await evaluate<boolean>(expression)) return
      await sleep(100)
    }
    throw new Error(`timed out waiting for ${what}`)
  }

  const onPreview = async (requestId: string, method: string) => {
    // A shift needs an earlier frame to compare with, so the answer waits until the skeleton has painted.
    await until(
      'the skeleton to paint',
      `window.joinFrames >= ${SKELETON_FRAMES}`
    )
    if (answer === 'connection refused')
      return send('Fetch.failRequest', {
        requestId,
        errorReason: 'ConnectionRefused',
      })
    const preflight = method === 'OPTIONS'
    return send('Fetch.fulfillRequest', {
      requestId,
      responseCode: preflight ? 204 : answer.status,
      responseHeaders: CORS,
      body: preflight ? '' : btoa(JSON.stringify(answer.body)),
    })
  }

  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data)) as {
      id?: number
      result?: unknown
      method?: string
      params?: { requestId?: string; request?: { method: string } }
    }
    if (message.id !== undefined) pending.get(message.id)?.(message.result)
    if (
      message.method === 'Fetch.requestPaused' &&
      message.params?.requestId &&
      message.params.request
    )
      void onPreview(message.params.requestId, message.params.request.method)
  })

  try {
    await send('Page.enable')
    await send('DOM.enable')
    await send('CSS.enable')
    await send('Network.enable')
    await send('Fetch.enable', {
      patterns: [{ urlPattern: '*canopy-invites/preview*' }],
    })
    await send('Page.addScriptToEvaluateOnNewDocument', { source: PROBE })

    const { userAgent } = await send<{ userAgent: string }>(
      'Browser.getVersion'
    )
    // The first load under mobile emulation draws the fallback font even when the web font is cached, so it happens
    // here and not in a web font pass that a shard starts with.
    await send('Emulation.setDeviceMetricsOverride', {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: 1,
      mobile: viewport.mobile,
    })
    await send('Page.navigate', { url: `${base}/join/abc` })
    await until('load', `document.readyState === 'complete'`)

    // A cached font file arrives inside the block period of font-display: optional, so the page draws it. A blocked
    // one never arrives.
    await send('Network.setCacheDisabled', { cacheDisabled: !font.webFont })
    await send('Network.setBlockedURLs', {
      urls: font.webFont ? [] : ['*.woff2'],
    })
    if (font.webFont) {
      await send('Page.navigate', { url: `${base}/join/abc` })
      await until(
        'the web font',
        `[...document.fonts].some((face) => face.status === 'loaded')`
      )
    }
    // The join page has no locale in its path, so it follows the browser language.
    await send('Emulation.setUserAgentOverride', {
      userAgent,
      acceptLanguage: language,
    })
    const settled = async () => {
      await until(
        'the invite view',
        `document.querySelector('main h1') !== null`
      )
      // The consent banner and its settings link mount after hydration, and a shift is reported with the next frame.
      await until(
        'hydration',
        `document.querySelector('.m-consent-settings') !== null`
      )
      await evaluate(TWO_FRAMES)
      await sleep(300)
    }
    // How many lines each sweep text takes unclamped on this phone, and the counts a run has measured.
    const wraps = new Map<string, string>()
    const measured = new Set<string>()
    let skipped = 0
    for (const consent of CONSENTS)
      for (const c of CASES) {
        if (c.sweep !== undefined) {
          if (!('sweep' in viewport && consent === 'no stored choice')) continue
          const lines = wraps.get(c.name)
          if (lines !== undefined && measured.has(lines)) {
            skipped++
            continue
          }
        }
        const name = `${language}, ${c.name}, ${viewport.name}, ${consent}, ${font.name}`
        answer = c.answer
        await evaluate(
          consent === 'stored choice'
            ? `localStorage.setItem('analytics-consent', 'denied:' + Date.now())`
            : `localStorage.clear()`
        )
        await send('Page.navigate', { url: `${base}/join/abc` })
        try {
          await settled()
          const seen = await evaluate<{
            heading: string
            shifts: Array<number>
            skeleton: Box
            card: Box
            button: Box | null
            banner: Box | null
            pageWidth: number
            clamped: ReadonlyArray<string>
          }>(
            `({heading:document.querySelector('main h1').textContent,shifts:window.joinShifts,skeleton:window.joinSkeleton,card:${BOX}('main > div'),button:${BOX}('main a[href^="lily:"]'),banner:${BOX}('.m-consent'),pageWidth:document.documentElement.scrollWidth,clamped:['main p','main h1'].filter(q=>{const e=document.querySelector(q);return e.scrollHeight-e.clientHeight>parseFloat(getComputedStyle(e).lineHeight)/2})})`
          )
          const { root } = await send<{ root: { nodeId: number } }>(
            'DOM.getDocument',
            { depth: 0 }
          )
          const { nodeId } = await send<{ nodeId: number }>(
            'DOM.querySelector',
            { nodeId: root.nodeId, selector: 'main h1' }
          )
          const { fonts } = await send<{
            fonts: ReadonlyArray<{ familyName: string }>
          }>('CSS.getPlatformFontsForNode', { nodeId })
          const family = fonts.map((f) => f.familyName).join(', ')
          const webFont = family.includes('Space Grotesk')
          const cls = Array.reduce(seen.shifts, 0, (sum, v) => sum + v)
          const banner =
            seen.banner !== null && seen.banner.height > 0 ? seen.banner : null
          const isPreview =
            c.answer !== 'connection refused' && c.answer.status === 200
          const problems = Array.filter(
            [
              webFont === font.webFont
                ? null
                : problem(
                    'font',
                    `the heading is drawn in "${family}" (want the ${font.name})`
                  ),
              seen.heading === c.heading(t)
                ? null
                : problem(
                    'heading',
                    `heading "${seen.heading}" (want "${c.heading(t)}")`
                  ),
              cls === 0
                ? null
                : problem('shift', `layout shift ${cls.toFixed(4)} (want 0)`),
              seen.card.top === seen.skeleton.top
                ? null
                : problem(
                    'cardTop',
                    `the card top moved from ${seen.skeleton.top}px to ${seen.card.top}px`
                  ),
              seen.pageWidth <= viewport.width
                ? null
                : problem(
                    'width',
                    `the page is ${seen.pageWidth}px wide in a ${viewport.width}px viewport`
                  ),
              c.skeletonTwin !== true ||
              Math.abs(seen.card.height - seen.skeleton.height) <=
                SKELETON_SLACK
                ? null
                : problem(
                    'skeleton',
                    `the skeleton card is ${seen.skeleton.height}px tall and the invite preview ${seen.card.height}px (want within ${SKELETON_SLACK}px)`
                  ),
              !isPreview || seen.button !== null
                ? null
                : problem('button', 'the invite preview has no open button'),
              // The fallback font overflows its line box by a pixel or two, so only half a line or more counts.
              viewport.mobile || seen.clamped.length === 0
                ? null
                : problem(
                    'desktopClamp',
                    `the desktop cuts off ${seen.clamped.join(' and ')}`
                  ),
              seen.button === null ||
              banner === null ||
              seen.button.bottom <= banner.top
                ? null
                : problem(
                    'banner',
                    `the consent banner starts at ${banner.top}px and covers the open button, which ends at ${seen.button.bottom}px`
                  ),
            ],
            Predicate.isNotNull
          )
          if (problems.length > 0) failed = true
          for (const p of problems) found.add(p.kind)
          report.push(
            `${problems.length === 0 ? 'ok  ' : 'FAIL'} ${name}\n     card top ${seen.card.top}px, height ${seen.skeleton.height}px as skeleton, ${seen.card.height}px after${seen.button !== null && banner !== null ? `, open button ends at ${seen.button.bottom}px, banner starts at ${banner.top}px` : ''}${problems.map((p) => `\n     ${p.detail}`).join('')}`
          )
          if (c.sweep !== undefined) {
            const { element } = c.sweep
            if (!wraps.has(c.name)) {
              const group = Array.filter(
                CASES,
                (other) => other.sweep?.element === element
              )
              const lines = await evaluate<ReadonlyArray<number>>(
                `(()=>{const e=document.querySelector(${JSON.stringify(element)});e.style.cssText='display:block;overflow:visible;-webkit-line-clamp:unset';const line=parseFloat(getComputedStyle(e).lineHeight);return ${JSON.stringify(group.map((other) => other.sweep?.text(t)))}.map(text=>{e.textContent=text;return Math.round(e.getBoundingClientRect().height/line)})})()`
              )
              Array.forEach(group, (other, i) => {
                wraps.set(other.name, `${element} on ${lines[i]} lines`)
              })
            }
            const own = wraps.get(c.name)
            if (own !== undefined) measured.add(own)
          }
        } catch (error) {
          failed = true
          report.push(
            `FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`
          )
        }
      }
    if (skipped > 0)
      report.push(
        `     skipped ${skipped} sweep texts that wrap like one measured above (${language}, ${viewport.name}, ${font.name})`
      )
    // The server is another origin, which has no stored choice, so the banner shows.
    const name = `${language}, page sent in pieces, ${viewport.name}, no stored choice, ${font.name}`
    answer = PLAIN.answer
    await send('Page.navigate', { url: `${piecewise.url.origin}${IN_PIECES}` })
    try {
      await settled()
      const cls = Array.reduce(
        await evaluate<ReadonlyArray<number>>('window.joinShifts'),
        0,
        (sum, v) => sum + v
      )
      if (cls !== 0) {
        failed = true
        found.add('pieces')
      }
      report.push(
        `${cls === 0 ? 'ok  ' : 'FAIL'} ${name}${cls === 0 ? '' : `\n     layout shift ${cls.toFixed(4)} (want 0)`}`
      )
    } catch (error) {
      failed = true
      report.push(
        `FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`
      )
    }
  } catch (error) {
    failed = true
    report.push(
      `FAIL ${language}, ${viewport.name}, ${font.name}: ${error instanceof Error ? error.message : String(error)}`
    )
  } finally {
    socket.close()
    await chrome.close()
  }
  return { report, found, failed }
}

let failed = false
const found = new Set<Problem>()
for (const pass of PASSES) {
  const waiting = [...VIEWPORTS]
  const outcomes = new Map<
    (typeof VIEWPORTS)[number],
    Awaited<ReturnType<typeof measure>>
  >()
  await Promise.all(
    Array.map(Array.range(1, BROWSERS), async () => {
      for (
        let viewport = waiting.shift();
        viewport !== undefined;
        viewport = waiting.shift()
      )
        outcomes.set(viewport, await measure(pass, viewport))
    })
  )
  for (const viewport of VIEWPORTS) {
    const outcome = outcomes.get(viewport)
    if (outcome === undefined)
      throw new Error(`no browser measured the ${viewport.name}`)
    for (const line of outcome.report) console.log(line)
    for (const kind of outcome.found) found.add(kind)
    if (outcome.failed) failed = true
  }
}
if (found.size > 0) {
  console.log(
    '\nTo fix, see "The join card hangs from a fixed top edge" in packages/web/CLAUDE.md:'
  )
  for (const kind of found) console.log(`  ${kind}: ${FIXES[kind]}`)
}
process.exit(failed ? 1 : 0)
