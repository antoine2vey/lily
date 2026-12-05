import { Array, Duration, Option } from 'effect'
import { en } from '../src/i18n/en'
import { fr } from '../src/i18n/fr'
import { launchChrome } from './chrome'

// usage: bun scripts/consent-check.ts [base=http://127.0.0.1:8088]
// Drives headless Chrome over CDP against the prerendered build (`preview`) and fails when the site contacts Google
// or holds a Google Analytics cookie without consent. It needs network access to Google for the Accept steps.

const [base = 'http://127.0.0.1:8088'] = process.argv.slice(2)
// The tag loads from an idle callback with a 5 s timeout, so a quiet page has settled once its clock has run this far.
const SETTLE_MS = 6500
// Chrome runs the page clock that far in milliseconds, and only waits on the requests the page sends meanwhile.
const SETTLE_LIMIT_MS = 60_000
// Every page bundle is held until the prerendered page has painted this many frames, so no load hydrates before the paint probe has seen it.
const PRERENDERED_FRAMES = 10
const GOOGLE =
  /(^|\.)(googletagmanager\.com|google-analytics\.com|analytics\.google\.com|doubleclick\.net)$/

const ANALYTICS = 'packages/web/src/lib/analytics.ts'
const FIXES = {
  html: `Keep every Google Analytics host out of the prerendered HTML. ${ANALYTICS} is the only path that loads it, after the visitor accepts.`,
  leak: `Nothing may contact Google or keep a _ga cookie before Accept or after Refuse. Load Google only through setAnalytics in ${ANALYTICS}, and add no preconnect, tag or cookie for it elsewhere.`,
  missing: `Accept must load Google Analytics from the idle callback after load in ${ANALYTICS}. If the code is unchanged, this machine cannot reach Google.`,
  banner:
    'The prerendered banner shows only under <html data-consent="ask">, which CONSENT_SCRIPT in packages/web/src/lib/consent.ts writes before the first paint and a rule in packages/web/src/components/site/site.css reads. A hydrated banner carries data-live and always shows. Fix the link of that chain the failing step names.',
  painted:
    'A stored choice must keep the banner from every frame. CONSENT_SCRIPT in packages/web/src/lib/consent.ts must run in the head and write the choice to <html data-consent> before the first paint.',
  clientId: `A reload after Accept must keep the _ga cookie. Only a Refuse may expire it, through stop() in ${ANALYTICS}.`,
} as const
type Problem = keyof typeof FIXES
let failed = false
const found = new Set<Problem>()
const fail = (kind: Problem) => {
  failed = true
  found.add(kind)
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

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
let requests: Array<string> = []
let bundles: 'held' | 'blocked' = 'held'
let onClockRan = () => {}
const send = <T>(method: string, params: object = {}): Promise<T> =>
  new Promise((resolve) => {
    const id = ++nextId
    pending.set(id, (result) => resolve(result as T))
    socket.send(JSON.stringify({ id, method, params }))
  })
socket.addEventListener('message', (event) => {
  const message = JSON.parse(String(event.data)) as {
    id?: number
    result?: unknown
    method?: string
    params?: { requestId?: string; request?: { url: string } }
  }
  if (message.id !== undefined) pending.get(message.id)?.(message.result)
  if (message.method === 'Emulation.virtualTimeBudgetExpired') onClockRan()
  if (message.method === 'Network.requestWillBeSent' && message.params?.request)
    requests.push(message.params.request.url)
  if (message.method === 'Fetch.requestPaused' && message.params?.requestId)
    void (message.params.request?.url.includes('/g/collect')
      ? send('Fetch.failRequest', {
          requestId: message.params.requestId,
          errorReason: 'BlockedByClient',
        })
      : onBundle(message.params.requestId))
})

const evaluate = async <T>(expression: string): Promise<T> =>
  (
    await send<{ result: { value: T } }>('Runtime.evaluate', {
      expression,
      returnByValue: true,
    })
  ).result.value

const until = async (what: string, expression: string) => {
  for (let i = 0; i < 100; i++) {
    if (await evaluate<boolean>(expression)) return
    await sleep(100)
  }
  throw new Error(`timed out waiting for ${what}`)
}

const onBundle = async (requestId: string) => {
  if (bundles === 'blocked')
    return send('Fetch.failRequest', {
      requestId,
      errorReason: 'BlockedByClient',
    })
  try {
    await until(
      'the prerendered page to paint',
      `window.consentFrames >= ${PRERENDERED_FRAMES}`
    )
  } catch (error) {
    failed = true
    console.log(
      `FAIL ${error instanceof Error ? error.message : String(error)}`
    )
  }
  return send('Fetch.continueRequest', { requestId })
}

const googleRequests = () =>
  Array.filter(requests, (url) => GOOGLE.test(new URL(url).hostname))
const gaCookies = async () =>
  Array.filter(
    (
      await send<{ cookies: Array<{ name: string; value: string }> }>(
        'Network.getAllCookies'
      )
    ).cookies,
    (c) => c.name.startsWith('_ga')
  )
const clientId = async () =>
  Array.findFirst(await gaCookies(), (c) => c.name === '_ga').pipe(
    Option.map((c) => c.value),
    Option.getOrElse(() => '(no _ga cookie)')
  )

const BANNER = `(b => b !== null && b.getClientRects().length > 0)(document.querySelector('.m-consent'))`
const PAINT_PROBE = `(function probe(){window.consentFrames=(window.consentFrames||0)+1;if(${BANNER})window.consentPainted=true;requestAnimationFrame(probe)})()`
const hydrated = () =>
  until('hydration', `document.querySelector('footer button') !== null`)
const clickButton = (label: string) =>
  evaluate<boolean>(
    `(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)});b?.click();return b!==undefined})()`
  )
const open = async (path: string) => {
  requests = []
  await send('Page.navigate', { url: `${base}${path}` })
  await until('load', `document.readyState === 'complete'`)
}
const reload = async () => {
  requests = []
  await send('Page.reload')
  await sleep(300)
  await until('load', `document.readyState === 'complete'`)
}

// Runs the page clock SETTLE_MS ahead in place of waiting that long. Under Chrome's virtual time every timer and
// idle callback due in that span fires, and the clock stops while a request is in flight, so a tag that a wait of
// SETTLE_MS would have seen load has loaded here too.
const settle = async () => {
  const before = await evaluate<number>('performance.now()')
  const ran = new Promise<void>((resolve) => {
    onClockRan = resolve
  })
  await send('Emulation.setVirtualTimePolicy', {
    policy: 'pauseIfNetworkFetchesPending',
    budget: SETTLE_MS,
  })
  const inTime = await Promise.race([
    ran.then(() => true),
    sleep(SETTLE_LIMIT_MS).then(() => false),
  ])
  if (!inTime)
    throw new Error(
      `the page clock did not run ${SETTLE_MS} ms within ${SETTLE_LIMIT_MS} ms, so a request never finished`
    )
  // The clock stops once it has run that far, and a navigation never finishes on a stopped clock.
  await send('Emulation.setVirtualTimePolicy', { policy: 'advance' })
  const elapsed = (await evaluate<number>('performance.now()')) - before
  if (elapsed < SETTLE_MS)
    throw new Error(
      `the page clock ran ${elapsed} ms where the check needs ${SETTLE_MS}, so Chrome's virtual time no longer works as settle() expects`
    )
}

const step = async (
  name: string,
  expected: { banner: boolean; google: boolean; cookies: boolean }
) => {
  await settle()
  const seen = {
    banner: await evaluate<boolean>(BANNER),
    google: googleRequests(),
    cookies: Array.map(await gaCookies(), (c) => c.name),
  }
  const google = Array.isReadonlyArrayNonEmpty(seen.google)
  const cookies = Array.isReadonlyArrayNonEmpty(seen.cookies)
  if (seen.banner !== expected.banner) fail('banner')
  if ((google && !expected.google) || (cookies && !expected.cookies))
    fail('leak')
  if ((!google && expected.google) || (!cookies && expected.cookies))
    fail('missing')
  const ok =
    seen.banner === expected.banner &&
    google === expected.google &&
    cookies === expected.cookies
  console.log(
    `${ok ? 'ok  ' : 'FAIL'} ${name}\n     banner=${seen.banner} (want ${expected.banner})  google requests=${seen.google.length} (want ${expected.google ? 'some' : 'none'})  _ga cookies=[${seen.cookies.join(', ')}] (want ${expected.cookies ? 'some' : 'none'})`
  )
  for (const url of Array.dedupe(
    Array.map(seen.google, (u) => u.split('?')[0])
  ))
    console.log(`     -> ${url}`)
}

const neverPainted = async (name: string) => {
  const painted = await evaluate<boolean>('window.consentPainted === true')
  if (painted) fail('painted')
  console.log(
    `${painted ? 'FAIL' : 'ok  '} ${name}, the banner showed in no frame`
  )
}

const NONE = { google: false, cookies: false }
const LOADED = { google: true, cookies: true }

try {
  await send('Network.enable')
  await send('Page.enable')
  // A cached bundle skips the Fetch domain, so nothing would hold it.
  await send('Network.setCacheDisabled', { cacheDisabled: true })
  // A hit is still seen on the Network domain, then dropped before it reaches the production property.
  await send('Fetch.enable', {
    patterns: [{ urlPattern: '*/assets/*.js' }, { urlPattern: '*/g/collect*' }],
  })
  await send('Page.addScriptToEvaluateOnNewDocument', { source: PAINT_PROBE })

  const html = await (await fetch(`${base}/en`)).text()
  const inHtml = /googletagmanager|google-analytics/.test(html)
  if (inHtml) fail('html')
  console.log(
    `${inHtml ? 'FAIL' : 'ok  '} prerendered /en HTML names no Google Analytics host`
  )

  await open('/en')
  await step('fresh visit to /en', { banner: true, ...NONE })
  if (failed) throw new Error('the site does not ask before loading analytics')

  await clickButton(en.Consent.refuse)
  await step('after Refuse', { banner: false, ...NONE })

  requests = []
  await evaluate(`document.querySelector('footer a[href="/en/about"]').click()`)
  await until('client navigation', `location.pathname === '/en/about'`)
  await step('Refuse, after a client navigation to /en/about', {
    banner: false,
    ...NONE,
  })

  await reload()
  await step('Refuse, after a reload', { banner: false, ...NONE })
  await neverPainted('Refuse, after a reload')

  await hydrated()
  await clickButton(en.Consent.settings)
  await until('banner', BANNER)
  await step('Refuse, banner reopened from the footer', {
    banner: true,
    ...NONE,
  })

  requests = []
  await clickButton(en.Consent.accept)
  await step('changed to Accept', { banner: false, ...LOADED })

  const accepted = await clientId()
  await reload()
  await step('Accept, after a reload', { banner: false, ...LOADED })
  await neverPainted('Accept, after a reload')
  const reloaded = await clientId()
  if (reloaded !== accepted) fail('clientId')
  console.log(
    `${reloaded === accepted ? 'ok  ' : 'FAIL'} Accept, the _ga client id survives the reload\n     before=${accepted}  after=${reloaded}`
  )

  await hydrated()
  await clickButton(en.Consent.settings)
  await until('banner', BANNER)
  requests = []
  await clickButton(en.Consent.refuse)
  await step('changed back to Refuse', { banner: false, ...NONE })

  requests = []
  await evaluate(`gtag('event', 'consent_check')`)
  await step('Refuse again, after a Google Analytics event on the same page', {
    banner: false,
    ...NONE,
  })

  requests = []
  await evaluate(`document.querySelector('footer a[href="/en/blog"]').click()`)
  await until('client navigation', `location.pathname === '/en/blog'`)
  await step('Refuse again, after a client navigation to /en/blog', {
    banner: false,
    ...NONE,
  })

  await reload()
  await step('Refuse again, after a reload', { banner: false, ...NONE })

  await evaluate(
    `localStorage.setItem('analytics-consent', 'granted:' + (Date.now() - ${Duration.toMillis(Duration.days(400))}))`
  )
  await reload()
  await step('an Accept older than 180 days, after a reload', {
    banner: true,
    ...NONE,
  })

  await evaluate(`localStorage.clear()`)
  bundles = 'blocked'
  await open('/en/blog')
  await step('fresh visit to /en/blog, bundles blocked so it never hydrates', {
    banner: true,
    ...NONE,
  })
  bundles = 'held'

  await send('Emulation.setScriptExecutionDisabled', { value: true })
  await open('/en/blog')
  await step('fresh visit to /en/blog with JavaScript disabled', {
    banner: false,
    ...NONE,
  })
  await send('Emulation.setScriptExecutionDisabled', { value: false })

  await open('/join/abc')
  await step('fresh visit to the join page', { banner: true, ...NONE })

  // The join page has no locale in its path, so it follows the browser language.
  const join = (await evaluate<string>('navigator.language')).startsWith('fr')
    ? fr
    : en
  await clickButton(join.Consent.refuse)
  await until('banner closed', `!(${BANNER})`)
  await clickButton(join.Consent.settings)
  await until('banner', BANNER)
  await step('join page, banner reopened from its own button', {
    banner: true,
    ...NONE,
  })
} catch (error) {
  failed = true
  console.log(`FAIL ${error instanceof Error ? error.message : String(error)}`)
} finally {
  socket.close()
  await chrome.close()
}
if (found.size > 0) {
  console.log(
    '\nTo fix, see "Analytics needs consent" in packages/web/CLAUDE.md:'
  )
  for (const kind of found) console.log(`  ${kind}: ${FIXES[kind]}`)
}
process.exit(failed ? 1 : 0)
