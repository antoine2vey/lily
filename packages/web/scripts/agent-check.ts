import { Array, Option, pipe, Record, String as Str } from 'effect'
import { en } from '../src/i18n/en'
import { fr } from '../src/i18n/fr'
import { checkOpenApi } from './openapi-check'

// usage: bun scripts/agent-check.ts [base=http://127.0.0.1:8088]

const [base = 'http://127.0.0.1:8088'] = process.argv.slice(2)

const ORIGIN = 'https://withlily.app'
const MCP_URL = 'https://mcp.withlily.app/mcp'
const MARKDOWN = 'text/markdown; charset=utf-8'
const FRENCH = 'fr-FR,fr;q=0.9,en;q=0.8'
const ALIASES: Record<string, string> = {
  '/about': '/about',
  '/team': '/team',
  '/blog': '/blog',
  '/privacy': '/privacy',
  '/terms': '/terms',
  '/support': '/support',
  '/contact': '/support',
  '/watering-calculator': '/watering-calculator',
  '/mcp': '/mcp',
}
const STARTUP_MS = 60_000

const failures: Array<string> = []
const expect = (ok: boolean, message: string) => {
  if (!ok) failures.push(message)
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const get = (path: string, headers: Record<string, string> = {}) =>
  fetch(`${base}${path}`, { headers, redirect: 'manual' })

const served = async () => {
  for (let waited = 0; waited < STARTUP_MS; waited += 200) {
    try {
      const response = await get('/sitemap.xml')
      if (response.ok) return await response.text()
    } catch {
      // The server is still starting.
    }
    await sleep(200)
  }
  throw new Error(`${base}/sitemap.xml did not answer`)
}

// fetch joins repeated Vary headers with a comma.
const varies = (response: Response): ReadonlyArray<string> =>
  pipe(
    Str.split(response.headers.get('vary') ?? '', ','),
    Array.map((token) => Str.toLowerCase(Str.trim(token))),
    Array.filter(Str.isNonEmpty)
  )

const sitemap = await served()
const locs = pipe(
  Array.fromIterable(sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)),
  Array.map((m) => Option.fromNullishOr(m[1])),
  Array.getSomes
)
const post = pipe(
  locs,
  Array.findFirst((loc) => /\/en\/blog\/(?!page\/)[^/]+$/.test(loc)),
  Option.map((loc) => new URL(loc).pathname),
  Option.getOrElse(() => '/en/blog/<no post in sitemap.xml>')
)

for (const [language, locale] of [
  [undefined, 'en'],
  ['en-US,en;q=0.9', 'en'],
  [FRENCH, 'fr'],
] as const) {
  const response = await get(
    '/',
    language ? { 'Accept-Language': language } : {}
  )
  const label = `/ with Accept-Language ${language ?? '(none)'}`
  expect(
    response.status === 301,
    `${label}: status ${response.status}, expected 301`
  )
  expect(
    response.headers.get('location') === `/${locale}`,
    `${label}: Location ${response.headers.get('location')}, expected /${locale}`
  )
  expect(
    Array.contains(varies(response), 'accept-language'),
    `${label}: Vary "${response.headers.get('vary')}" lacks Accept-Language`
  )
}

for (const [alias, target] of Record.toEntries(ALIASES)) {
  for (const [language, locale] of [
    [undefined, 'en'],
    [FRENCH, 'fr'],
  ] as const) {
    const response = await get(
      alias,
      language ? { 'Accept-Language': language } : {}
    )
    const expected = `/${locale}${target}`
    expect(
      response.status === 301 && response.headers.get('location') === expected,
      `${alias} (${locale}): ${response.status} to ${response.headers.get('location')}, expected 301 to ${expected}`
    )
  }
}

for (const path of ['/en', '/fr', '/en/about', '/en/mcp', post]) {
  const markdown = await get(path, { Accept: 'text/markdown' })
  const body = await markdown.text()
  expect(
    markdown.status === 200,
    `${path} as markdown: status ${markdown.status}`
  )
  expect(
    markdown.headers.get('content-type') === MARKDOWN,
    `${path} as markdown: Content-Type ${markdown.headers.get('content-type')}, expected ${MARKDOWN}`
  )
  expect(
    Array.contains(varies(markdown), 'accept'),
    `${path} as markdown: Vary "${markdown.headers.get('vary')}" lacks Accept`
  )
  expect(
    body.startsWith('---\n') && /^# \S/m.test(body),
    `${path} as markdown: no front matter or no h1`
  )
  expect(
    body.includes(`url: "${ORIGIN}${path}"`),
    `${path} as markdown: front matter lacks url "${ORIGIN}${path}"`
  )

  const html = await get(path, { Accept: 'text/html' })
  expect(
    html.status === 200 &&
      (html.headers.get('content-type') ?? '').startsWith('text/html'),
    `${path} as HTML: ${html.status} ${html.headers.get('content-type')}`
  )
  expect(
    Array.contains(varies(html), 'accept'),
    `${path} as HTML: Vary "${html.headers.get('vary')}" lacks Accept`
  )
}

const home = await (await get('/en', { Accept: 'text/markdown' })).text()
for (const shown of [
  en.Pricing.monthly.amount,
  en.Pricing.yearly.amount,
  ...Array.map(en.Faq.items, (item) => item.q),
]) {
  expect(home.includes(shown), `/en as markdown lacks "${shown}"`)
}
for (const mock of [
  en.Phone.ask.assistant,
  en.Story.scan.try,
  en.Story.care.try,
]) {
  expect(
    !home.includes(mock),
    `/en as markdown holds "${mock}" from the mock app. Add its class to DROPPED_CLASSES in scripts/markdown.ts`
  )
}

const missingMarkdown = await get('/agent-check-missing-page', {
  Accept: 'text/markdown',
})
expect(
  missingMarkdown.status === 404 &&
    missingMarkdown.headers.get('content-type') === MARKDOWN &&
    (await missingMarkdown.text()).includes(`${ORIGIN}/llms.txt`),
  `a missing page as markdown: ${missingMarkdown.status} ${missingMarkdown.headers.get('content-type')}, expected 404 ${MARKDOWN} linking to llms.txt`
)
const missingHtml = await get('/agent-check-missing-page', {
  Accept: 'text/html',
})
expect(
  missingHtml.status === 404 &&
    (missingHtml.headers.get('content-type') ?? '').startsWith('text/html'),
  `a missing page as HTML: ${missingHtml.status} ${missingHtml.headers.get('content-type')}, expected 404 text/html`
)

for (const alias of ['/developers', '/docs', '/api']) {
  for (const [language, locale] of [
    [undefined, 'en'],
    [FRENCH, 'fr'],
  ] as const) {
    const response = await get(
      alias,
      language ? { 'Accept-Language': language } : {}
    )
    const expected = `/${locale}/mcp`
    expect(
      response.status === 302 &&
        response.headers.get('location') === expected &&
        Array.contains(varies(response), 'accept-language'),
      `${alias} (${locale}): ${response.status} to ${response.headers.get('location')}, Vary "${response.headers.get('vary')}", expected 302 to ${expected} varying by Accept-Language`
    )
  }
}

for (const [locale, footer] of [
  ['en', en.Footer],
  ['fr', fr.Footer],
] as const) {
  for (const path of [`/${locale}`, `/${locale}/blog`]) {
    const html = await (await get(path, { Accept: 'text/html' })).text()
    const links = html.slice(html.indexOf('<footer'))
    for (const [href, label] of [
      [`/${locale}/mcp`, footer.developers],
      ['https://github.com/antoine2vey/lily', footer.github],
    ] as const) {
      expect(
        links.includes(`href="${href}">${label}</a>`),
        `${path}: the footer has no "${label}" link to ${href}`
      )
    }
  }
}

const page = await (await get('/en', { Accept: 'text/html' })).text()
const head = page.slice(0, page.indexOf('</head>'))
const meta = (attr: string, name: string) =>
  new RegExp(`<meta[^>]*${attr}="${name}"[^>]*content="([^"]*)"`).exec(
    head
  )?.[1]
expect(
  !/noindex/.test(meta('name', 'robots') ?? ''),
  '/en carries a noindex robots meta'
)
expect(Boolean(meta('property', 'og:image')), '/en has no og:image')
expect(Boolean(meta('property', 'og:type')), '/en has no og:type')
expect(
  head.includes(`<link rel="canonical" href="${ORIGIN}/en"`),
  '/en has no canonical link to itself'
)
expect(/<html[^>]* lang="en"/.test(page), '/en has no <html lang="en">')

type Node = Record<string, unknown>
const nodes: ReadonlyArray<Node> = Array.map(
  Array.fromIterable(
    page.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)
  ),
  (m) => JSON.parse(m[1] ?? '{}') as Node
)
const ofType = (type: string) =>
  Array.findFirst(nodes, (node) => node['@type'] === type)

const organization = ofType('Organization')
expect(
  Option.exists(
    organization,
    (org) =>
      globalThis.Array.isArray(org.contactPoint) &&
      org.contactPoint.length > 0 &&
      typeof org.address === 'object'
  ),
  '/en JSON-LD has no Organization with a contactPoint and an address'
)

const visible = Str.toLowerCase(
  page
    .slice(page.indexOf('<main'), page.indexOf('</main>'))
    .replace(/<(script|style|svg)[\s\S]*?<\/\1>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
)
const keywords = pipe(
  ofType('SoftwareApplication'),
  Option.flatMap((app) =>
    typeof app.keywords === 'string' ? Option.some(app.keywords) : Option.none()
  ),
  Option.map((list) => Array.map(Str.split(list, ','), Str.trim)),
  Option.getOrElse((): ReadonlyArray<string> => [])
)
expect(keywords.length > 0, '/en JSON-LD has no SoftwareApplication keywords')
for (const keyword of keywords) {
  expect(
    visible.includes(Str.toLowerCase(keyword)),
    `/en JSON-LD keyword "${keyword}" is not in the visible text of /en`
  )
}

const llms = await (await get('/llms.txt')).text()
expect(llms.includes('When to use'), '/llms.txt has no "When to use" section')
expect(llms.includes(MCP_URL), `/llms.txt does not name ${MCP_URL}`)

const CATALOG = '/.well-known/api-catalog'
const CATALOG_TYPE =
  'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"'
const CATALOG_LINK = `<${CATALOG}>; rel="api-catalog"`
const RESOURCE_METADATA =
  'https://mcp.withlily.app/.well-known/oauth-protected-resource/mcp'
const AUTH_SERVER_METADATA =
  'https://mcp.withlily.app/.well-known/oauth-authorization-server'

const catalogHead = await fetch(`${base}${CATALOG}`, { method: 'HEAD' })
expect(
  catalogHead.status === 200 &&
    catalogHead.headers.get('link') === CATALOG_LINK,
  `HEAD ${CATALOG}: ${catalogHead.status} Link ${catalogHead.headers.get('link')}, expected 200 with ${CATALOG_LINK} (RFC 9727 §2)`
)
const catalogResponse = await get(CATALOG)
expect(
  catalogResponse.headers.get('content-type') === CATALOG_TYPE,
  `${CATALOG}: Content-Type ${catalogResponse.headers.get('content-type')}, expected ${CATALOG_TYPE}`
)
interface Target {
  readonly href: string
  readonly hreflang?: unknown
}
interface LinkContext {
  readonly anchor: string
  readonly item?: ReadonlyArray<Target>
  readonly 'service-doc'?: ReadonlyArray<Target>
  readonly 'service-meta'?: ReadonlyArray<Target>
}
const catalog: { readonly linkset?: ReadonlyArray<LinkContext> } =
  await catalogResponse.json().catch(() => ({}))
expect(
  Array.join(Object.keys(catalog), ',') === 'linkset',
  `${CATALOG} must hold the sole member "linkset" (RFC 9264 §4.2.1), found ${Array.join(Object.keys(catalog), ', ')}`
)
for (const target of Array.flatMap(catalog.linkset ?? [], (context) => [
  ...(context['service-doc'] ?? []),
  ...(context['service-meta'] ?? []),
])) {
  expect(
    target.hreflang === undefined || globalThis.Array.isArray(target.hreflang),
    `${CATALOG}: hreflang of ${target.href} must be an array (RFC 9264 §4.2.4.1)`
  )
}
const bookmarks = Array.head(catalog.linkset ?? [])
expect(
  Option.exists(
    bookmarks,
    (context) =>
      context.anchor === `${ORIGIN}${CATALOG}` &&
      Array.contains(
        Array.map(context.item ?? [], (t) => t.href),
        MCP_URL
      )
  ),
  `${CATALOG}: the first linkset entry must be anchored at ${ORIGIN}${CATALOG} with an "item" link to ${MCP_URL} (RFC 9727 Appendix A.2; some agents read only the first entry), found ${JSON.stringify(Option.getOrUndefined(bookmarks))}`
)
const mcpEntry = Array.findFirst(
  catalog.linkset ?? [],
  (context) => context.anchor === MCP_URL
)
expect(
  Option.isSome(mcpEntry),
  `${CATALOG} has no linkset entry anchored at ${MCP_URL}`
)
const targets = (relation: 'service-doc' | 'service-meta') =>
  pipe(
    mcpEntry,
    Option.map((context) => Array.map(context[relation] ?? [], (t) => t.href)),
    Option.getOrElse((): ReadonlyArray<string> => [])
  )
for (const metadata of [RESOURCE_METADATA, AUTH_SERVER_METADATA]) {
  expect(
    Array.contains(targets('service-meta'), metadata),
    `${CATALOG} does not link the MCP server to ${metadata}, where its scopes are declared`
  )
}
for (const locale of ['en', 'fr']) {
  const doc = `${ORIGIN}/${locale}/mcp`
  expect(
    Array.contains(targets('service-doc'), doc),
    `${CATALOG} does not link the MCP server to ${doc}`
  )
}
for (const doc of targets('service-doc')) {
  const response = await get(Str.replace(ORIGIN, '')(doc))
  expect(
    response.status === 200,
    `${CATALOG} links to ${doc}, which answers ${response.status}`
  )
}
await checkOpenApi(get, catalog, expect)

for (const path of ['/', '/en']) {
  const response = await get(path, { Accept: 'text/html' })
  expect(
    response.headers.get('link') === CATALOG_LINK,
    `${path}: Link ${response.headers.get('link')}, expected ${CATALOG_LINK}`
  )
}
expect(
  head.includes(`<link rel="api-catalog" href="${CATALOG}"/>`),
  `/en has no <link rel="api-catalog" href="${CATALOG}">`
)
for (const path of ['/llms.txt', '/.well-known/apple-app-site-association']) {
  const response = await get(path)
  expect(
    response.headers.get('link') === null,
    `${path}: Link ${response.headers.get('link')}, expected none; only pages and the catalog name it`
  )
}
const mcpPage = await (await get('/en/mcp', { Accept: 'text/html' })).text()
expect(
  mcpPage.includes(`href="${RESOURCE_METADATA}"`),
  `/en/mcp does not link to ${RESOURCE_METADATA}`
)
expect(
  llms.includes(`${ORIGIN}${CATALOG}`) && llms.includes(RESOURCE_METADATA),
  `/llms.txt does not name ${ORIGIN}${CATALOG} and ${RESOURCE_METADATA}`
)

const DEPRECATION_HEADERS = ['Deprecation', 'Sunset', 'rel="deprecation"']
for (const [path, accept, notice] of [
  ['/en/mcp', 'text/markdown', '30 days'],
  ['/fr/mcp', 'text/markdown', '30 jours'],
  ['/llms.txt', '*/*', '30 days'],
  ['/auth.md', '*/*', '30 days'],
] as const) {
  const text = await (await get(path, { Accept: accept })).text()
  const missing = Array.filter(
    [notice, ...DEPRECATION_HEADERS],
    (term) => !text.includes(term)
  )
  expect(
    missing.length === 0,
    `${path} does not state the deprecation policy: it lacks ${Array.join(missing, ', ')}`
  )
}

for (const locale of ['en', 'fr']) {
  expect(
    Array.contains(locs, `${ORIGIN}/${locale}/mcp`),
    `/sitemap.xml does not list ${ORIGIN}/${locale}/mcp`
  )
}

const AUTH_MD = '/auth.md'
const MCP_ORIGIN = 'https://mcp.withlily.app'
const authMd = await get(AUTH_MD)
const authBody = await authMd.text()
expect(
  authMd.status === 200 &&
    authMd.headers.get('content-type') === MARKDOWN &&
    authBody.startsWith('# ') &&
    authBody.length >= 200,
  `${AUTH_MD}: ${authMd.status} ${authMd.headers.get('content-type')}, ${authBody.length} chars, expected 200 ${MARKDOWN} starting with "# " and at least 200 chars`
)
expect(
  llms.includes(`${ORIGIN}${AUTH_MD}`),
  `/llms.txt does not name ${ORIGIN}${AUTH_MD}`
)
const PROBED_WITH_POST = ['/oauth/token', '/oauth/revoke']
const COMPARED_TO_METADATA: Record<string, string> = {
  [MCP_ORIGIN]: 'issuer',
  [`${MCP_ORIGIN}/oauth/register`]: 'registration_endpoint',
}
const authServer: Record<string, unknown> = await (
  await fetch(AUTH_SERVER_METADATA)
)
  .json()
  .catch(() => ({}))
const named = Array.dedupe(
  Array.map(
    Array.fromIterable(
      authBody.matchAll(/https:\/\/(?:mcp\.)?withlily\.app[^\s"'`<>)]*/g)
    ),
    (m) => m[0].replace(/[.,]+$/, '')
  )
)
for (const url of named) {
  const field = COMPARED_TO_METADATA[url]
  if (field !== undefined) {
    expect(
      authServer[field] === url,
      `${AUTH_MD} names ${url}, but ${AUTH_SERVER_METADATA} gives ${field} ${authServer[field]}`
    )
    continue
  }
  const { origin, pathname, search } = new URL(url)
  const method =
    origin === MCP_ORIGIN && Array.contains(PROBED_WITH_POST, pathname)
      ? 'POST'
      : 'GET'
  const response =
    origin === ORIGIN
      ? await get(`${pathname}${search}`)
      : await fetch(url, { method, redirect: 'manual' })
  expect(
    response.status !== 404,
    `${AUTH_MD} names ${url}, which answers 404 to ${method}`
  )
}

for (const [ext, type] of [
  ['css', 'text/css'],
  ['js', 'application/javascript'],
] as const) {
  const asset = new RegExp(`"(/assets/[^"]+\\.${ext})"`).exec(page)?.[1]
  const response = asset ? await get(asset) : undefined
  expect(
    (response?.headers.get('content-type') ?? '').startsWith(type),
    `${asset ?? `a .${ext} asset of /en`}: Content-Type ${response?.headers.get('content-type')}, expected ${type}`
  )
}

if (failures.length > 0) {
  console.error(`[agent-check] ${failures.length} failure(s) on ${base}`)
  for (const failure of failures) console.error(`  ${failure}`)
  process.exit(1)
}
console.log(`[agent-check] ok on ${base}`)
