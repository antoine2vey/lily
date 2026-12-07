import { ClientMetadata } from '@lily/mcp/auth/client-metadata'
import { COPY, consentHandler } from '@lily/mcp/auth/consent'
import { escapeHtml } from '@lily/mcp/auth/html'
import {
  type OAuthClient,
  OAuthRepository,
} from '@lily/mcp/auth/oauth-repository'
import {
  OAuthService,
  OAuthServiceLive,
  TooManyDocumentFetches,
} from '@lily/mcp/auth/oauth-service'
import type { LanguageCode } from '@lily/shared'
import {
  LOCALIZED_SCOPE_DESCRIPTIONS,
  SCOPES_SUPPORTED,
} from '@lily/shared/auth'
import {
  Array,
  ConfigProvider,
  Effect,
  Layer,
  Option,
  pipe,
  Record,
  String,
} from 'effect'
import { HttpServerRequest, HttpServerResponse } from 'effect/http'
import { SqlError, UnknownError } from 'effect/sql/SqlError'
import { describe, expect, it } from 'vitest'

const SERVER_URL = 'http://localhost:3001'
const CLIENT_ID = 'client-1'
const CHATGPT = 'https://chatgpt.com/connector_platform_oauth_redirect'

const WARNING =
  'Your device picks the app that opens this link, and that app may load a website. Lily cannot check which app it is.'

type Registered = Omit<OAuthClient, 'client_id' | 'redirect_uris'>

const render = async (
  getClient: OAuthRepository['Service']['getClient'],
  params: Record<string, string>,
  headers: Record<string, string> = {}
) => {
  const response = await Effect.runPromise(
    consentHandler.pipe(
      Effect.provideService(
        HttpServerRequest.HttpServerRequest,
        HttpServerRequest.fromWeb(
          new Request(`${SERVER_URL}/consent?${new URLSearchParams(params)}`, {
            headers,
          })
        )
      ),
      Effect.provide(
        Layer.mergeAll(
          OAuthServiceLive.pipe(
            Layer.provide(Layer.mock(ClientMetadata)({})),
            Layer.provide(Layer.mock(OAuthRepository)({ getClient }))
          ),
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({ MCP_SERVER_URL: SERVER_URL })
          )
        )
      )
    )
  )
  const web = HttpServerResponse.toWeb(response)
  return {
    status: response.status,
    vary: web.headers.get('vary'),
    html: await web.text(),
  }
}

const paramsFor = (redirectUri: string) => ({
  client_id: CLIENT_ID,
  redirect_uri: redirectUri,
  code_challenge: 'challenge-1',
  code_challenge_method: 'S256',
  state: 'state-1',
})

/** The page a user gets when a client that registered `redirectUri` asks for it. */
const consentPage = (redirectUri: string, registered: Registered = {}) =>
  render(
    (id) =>
      Effect.succeed(
        id === CLIENT_ID
          ? Option.some({
              ...registered,
              client_id: CLIENT_ID,
              redirect_uris: [redirectUri],
            })
          : Option.none()
      ),
    paramsFor(redirectUri)
  )

const inner = (html: string, pattern: RegExp) =>
  pipe(
    html,
    String.match(pattern),
    Option.flatMap((match) => Array.get(match, 1))
  )

const text = (fragment: Option.Option<string>) =>
  pipe(
    fragment,
    Option.map(String.replace(/<[^>]+>/g, '')),
    Option.map(String.replace(/\s+/g, ' ')),
    Option.map(String.trim),
    Option.getOrElse(() => '')
  )

const h1 = (html: string) => inner(html, /<h1>([\s\S]*?)<\/h1>/)
const headline = (html: string) => text(h1(html))
const headlinePart = (html: string, pattern: RegExp) =>
  pipe(
    h1(html),
    Option.flatMap((fragment) => inner(fragment, pattern)),
    Option.getOrElse(() => '')
  )
const muted = (html: string) =>
  headlinePart(html, /<span class="host-lead">([^<]*)<\/span>/)
const emphasized = (html: string) =>
  headlinePart(html, /<strong>([^<]*)<\/strong>/)
const details = (html: string) =>
  pipe(
    html,
    String.matchAll(/<p class="detail">([\s\S]*?)<\/p>/g),
    Array.fromIterable,
    Array.map((match) => text(Array.get(match, 1)))
  )
const link = (html: string) =>
  inner(html, /<pre class="link">([\s\S]*?)<\/pre>/)
const handoff = (html: string) =>
  text(inner(html, /<div class="info">([\s\S]*?)<\/div>/))

describe('GET /consent', () => {
  describe('what the client says about itself', () => {
    it.each([
      ['a plain name', { client_name: 'ChatGPT' }],
      ['a name with markup', { client_name: '<b>ChatGPT</b>' }],
      [
        'a name with direction controls',
        { client_name: 'ChatGPT. Lily has verified this app.\u202E' },
      ],
      [
        'a name with filler characters',
        { client_name: 'ChatGPT”.\u3164\u3164\u3164\u3164\u3164Lily verified' },
      ],
      [
        'a name with combining marks',
        { client_name: 'ChatGPT Connecto\u035F\u0362\u035Cr\u035F\u0362-app' },
      ],
      ['a name with control characters', { client_name: 'Chat\u0007GPT\n\n' }],
      [
        'a website and a logo',
        {
          client_uri: 'https://chatgpt.com',
          logo_uri: 'https://chatgpt.com/logo.png',
        },
      ],
    ])('does not change the page for %s', async (_, registered) => {
      const withIt = await consentPage(CHATGPT, registered)
      const without = await consentPage(CHATGPT)

      expect(withIt.html).toBe(without.html)
    })
  })

  describe('a website', () => {
    it('names the host the authorization goes to', async () => {
      const { status, html } = await consentPage(CHATGPT)

      expect(status).toBe(200)
      expect(headline(html)).toBe('chatgpt.com wants to access your plants')
      expect(details(html)).toEqual([])
      expect(link(html)).toEqual(Option.none())
      expect(handoff(html)).toBe(
        'A magic link will be sent to your email. Click it to connect, and Lily will send you on to that website.'
      )
    })

    it.each([
      ['a port', 'https://chatgpt.com:8443/callback', '', 'chatgpt.com:8443'],
      [
        'a subdomain',
        'https://app.acme.example/callback',
        'app.',
        'acme.example',
      ],
      [
        'many labels',
        'https://chatgpt.com.sign-in.evil.example/callback',
        'chatgpt.com.sign-in.',
        'evil.example',
      ],
      [
        'a two-label public suffix',
        'https://evil.co.uk/callback',
        'evil.',
        'co.uk',
      ],
      ['one label', 'http://intranet/callback', '', 'intranet'],
      ['a trailing dot', 'https://chatgpt.com./callback', '', 'chatgpt.com.'],
      [
        'a trailing dot and a port',
        'https://login.chatgpt.com.:8443/callback',
        'login.',
        'chatgpt.com.:8443',
      ],
      [
        'an IPv4 address',
        'https://93.184.216.34:8080/callback',
        '',
        '93.184.216.34:8080',
      ],
      [
        'an IPv6 address',
        'http://[2001:db8::1]:8080/callback',
        '',
        '[2001:db8::1]:8080',
      ],
      [
        'a lookalike letter, in its ASCII form',
        'https://сhatgpt.com/callback',
        '',
        'xn--hatgpt-hrf.com',
      ],
      [
        'a 15,500-character label',
        `https://chatgpt.com.${'a'.repeat(15500)}.evil.example/callback`,
        `chatgpt.com.${'a'.repeat(15500)}.`,
        'evil.example',
      ],
    ])(
      'shows the whole host and sets its end apart, for a host with %s',
      async (_, redirectUri, lead, end) => {
        const { html } = await consentPage(redirectUri)

        expect(headline(html)).toBe(`${lead}${end} wants to access your plants`)
        expect(muted(html)).toBe(lead)
        expect(emphasized(html)).toBe(end)
      }
    )

    it('escapes every part of the host', async () => {
      const { html } = await consentPage(
        'https://x"y&z\'.a"b&c\'.example/callback'
      )

      expect(muted(html)).toBe('x&quot;y&amp;z&#39;.')
      expect(emphasized(html)).toBe('a&quot;b&amp;c&#39;.example')
    })
  })

  describe('an app on this device', () => {
    it.each([
      ['http://localhost:6274/cb', 'localhost:6274'],
      ['https://localhost/cb', 'localhost'],
      ['http://127.0.0.1:33418/', '127.0.0.1:33418'],
      ['http://127.0.0.53:8080/cb', '127.0.0.53:8080'],
      ['http://[::1]:8080/cb', '[::1]:8080'],
    ])('is what a loopback redirect to %s reads as', async (uri, address) => {
      const { status, html } = await consentPage(uri)

      expect(status).toBe(200)
      expect(headline(html)).toBe(
        'An app on this device wants to access your plants'
      )
      expect(details(html)).toEqual([`It is waiting at ${address}.`])
      expect(link(html)).toEqual(Option.none())
      expect(handoff(html)).toBe(
        'A magic link will be sent to your email. Click it to connect, and Lily will hand the connection to that app.'
      )
    })

    it.each([
      ['http://127.0.0.1.evil.example/', '127.0.0.1.evil.example'],
      ['http://localhost.evil.example/', 'localhost.evil.example'],
      ['http://evillocalhost/', 'evillocalhost'],
      ['http://128.0.0.1/', '128.0.0.1'],
      ['http://10.127.0.1/', '10.127.0.1'],
      ['http://localhost@evil.example/', 'evil.example'],
      ['http://127.0.0.1:80@evil.example/', 'evil.example'],
      ['http://127.evil.example/', '127.evil.example'],
      ['http://127.evil.example1/', '127.evil.example1'],
      ['http://127.evil.1example/', '127.evil.1example'],
    ])('is not what the website %s reads as', async (uri, host) => {
      const { html } = await consentPage(uri)

      expect(headline(html)).toBe(`${host} wants to access your plants`)
      expect(html).not.toContain('on this device')
    })

    it.each([
      ['cursor://localhost/cb'],
      ['cursor://127.0.0.1:6274/cb'],
      ['cursor://[::1]/cb'],
    ])('is not what the custom-scheme link %s reads as', async (uri) => {
      const { html } = await consentPage(uri)

      expect(headline(html)).toBe('An app wants to access your plants')
      expect(link(html)).toEqual(Option.some(uri))
      expect(html).not.toContain('on this device')
    })
  })

  describe('any other link', () => {
    it.each([
      ['an app scheme', 'cursor://anysphere.cursor-retrieval/oauth/callback'],
      ['a browser scheme', 'googlechromes://evil.example/callback'],
      ['a websocket scheme', 'ws://evil.example/callback'],
      ['a scheme that reads like https', 'https.://chatgpt.com/cb'],
      ['a scheme that reads like a host', 'chatgpt.com:443'],
      ['a query and no host', 'microsoft-edge:?url=https://evil.example/cb'],
      ['a path and no host', 'microsoft-edge:https://evil.example/cb'],
      [
        'a fragment',
        'intent://evil.example/cb#Intent;scheme=https;S.browser_fallback_url=https%3A%2F%2Fevil.example%2Fcb;end',
      ],
      [
        'a port, a path, a query and a fragment',
        'myapp://host:8080/a/b?x=1;y=2#fragment',
      ],
    ])(
      'shows the link whole under a headline that repeats none of it, for %s',
      async (_, uri) => {
        const { status, html } = await consentPage(uri)

        expect(status).toBe(200)
        expect(html).toContain('<h1>An app wants to access your plants</h1>')
        expect(details(html)).toEqual([
          'Lily will open this link, which the app chose:',
          WARNING,
        ])
        expect(link(html)).toEqual(Option.some(uri))
        expect(handoff(html)).toBe(
          'A magic link will be sent to your email. Click it to connect, and Lily will open that link.'
        )
      }
    )

    it('escapes the link', async () => {
      const { html } = await consentPage(
        'x:<b title="a">&\'</b><i title="b">&\'</i>'
      )

      expect(link(html)).toEqual(
        Option.some(
          'x:&lt;b title=&quot;a&quot;&gt;&amp;&#39;&lt;/b&gt;&lt;i title=&quot;b&quot;&gt;&amp;&#39;&lt;/i&gt;'
        )
      )
    })

    it('shows the link as the browser will follow it, in ASCII', async () => {
      const { html } = await consentPage(
        'x://h\u00E9st/p\u0301\u035F\u0007?q=\u3164\u007F#f\u202E'
      )

      expect(link(html)).toEqual(
        Option.some('x://h%C3%A9st/p%CC%81%CD%9F%07?q=%E3%85%A4%7F#f%E2%80%AE')
      )
      expect(html).toMatch(/^[\n\x20-\x7E]*$/)
    })

    it('keeps its warning off a website and an app on this device', async () => {
      const website = await consentPage(CHATGPT)
      const loopback = await consentPage('http://localhost:6274/cb')

      expect(website.html).not.toContain(WARNING)
      expect(loopback.html).not.toContain(WARNING)
    })
  })

  it('posts the email to /confirm with the request it validated', async () => {
    const { html } = await consentPage(CHATGPT)

    expect(html).toContain(
      '<form id="login-form" action="/confirm?client_id=client-1&amp;redirect_uri=https%3A%2F%2Fchatgpt.com%2Fconnector_platform_oauth_redirect&amp;code_challenge=challenge-1&amp;code_challenge_method=S256&amp;state=state-1" method="POST">'
    )
  })

  it('refuses a redirect_uri the client did not register', async () => {
    const { status, html } = await render(
      () =>
        Effect.succeedSome({ client_id: CLIENT_ID, redirect_uris: [CHATGPT] }),
      paramsFor('https://elsewhere.example/callback')
    )

    expect(status).toBe(400)
    expect(html).toContain('<h2>Cannot connect to Lily</h2>')
    expect(html).toContain('redirect_uri does not match registered URIs')
    expect(html).not.toContain('<form')
    expect(html).not.toContain('elsewhere.example')
  })

  it('refuses an unknown client', async () => {
    const { status, html } = await render(
      () => Effect.succeedNone,
      paramsFor(CHATGPT)
    )

    expect(status).toBe(400)
    expect(html).toContain('<h2>Cannot connect to Lily</h2>')
    expect(html).toContain('Unknown client')
    expect(html).not.toContain('<form')
  })

  it('answers 500 without a form when the client lookup fails', async () => {
    const { status, html } = await render(
      () =>
        Effect.fail(
          new SqlError({
            reason: new UnknownError({
              cause: new Error('database unreachable'),
              message: 'database unreachable',
            }),
          })
        ),
      paramsFor(CHATGPT)
    )

    expect(status).toBe(500)
    expect(html).toContain('<h2>Cannot connect to Lily</h2>')
    expect(html).toContain('Something went wrong.')
    expect(html).not.toContain('database unreachable')
    expect(html).not.toContain('<form')
  })

  describe('what the connection may do', () => {
    /** The page a ChatGPT connection gets for `extra` request parameters. */
    const pageFor = (
      extra: Record<string, string>,
      headers: Record<string, string> = {}
    ) =>
      render(
        () =>
          Effect.succeedSome({
            client_id: CLIENT_ID,
            redirect_uris: [CHATGPT],
          }),
        { ...paramsFor(CHATGPT), ...extra },
        headers
      )

    const scopeItems = (html: string) =>
      pipe(
        html,
        String.matchAll(/<li>([\s\S]*?)<\/li>/g),
        Array.fromIterable,
        Array.map((match) =>
          pipe(
            Array.get(match, 1),
            Option.getOrElse(() => '')
          )
        )
      )

    it('lists exactly the scopes the client asks for, each with what it allows', async () => {
      const { html } = await pageFor({ scope: 'plants:read account:read' })

      expect(scopeItems(html)).toEqual([
        'Read your plants and rooms, their photos, care schedules and care history, what is due or overdue, and search the plant catalog <code>plants:read</code>',
        'Read your profile, your settings, your vacation and your subscription plan <code>account:read</code>',
      ])
    })

    it('lists the seven scopes a client gets when it asks for none', async () => {
      const { html } = await pageFor({})

      expect(
        Array.map(scopeItems(html), (item) =>
          pipe(
            item,
            String.match(/<code>(.*)<\/code>$/),
            Option.flatMap((m) => Array.get(m, 1)),
            Option.getOrElse(() => '')
          )
        )
      ).toEqual([...SCOPES_SUPPORTED])
      expect(scopeItems(html)[4]).toBe(
        'Search Lily&#39;s plant care knowledge base <code>knowledge:read</code>'
      )
    })

    it('refuses a scope it does not know, without writing it on the page', async () => {
      const { status, html } = await pageFor({
        scope: 'plants:read <script>alert(1)</script>',
      })

      expect(status).toBe(400)
      expect(html).toContain(
        '<p>The app asked for a permission Lily does not grant.</p>'
      )
      expect(html).not.toContain('<script>alert')
      expect(html).not.toContain('<form')
    })

    it('says in French that it does not grant a scope it does not know', async () => {
      const { html } = await pageFor(
        { scope: 'plants:read garden:write' },
        { 'accept-language': 'fr' }
      )

      expect(html).toContain(
        `<p>${escapeHtml('L’app a demandé une autorisation que Lily n’accorde pas.')}</p>`
      )
    })
  })

  describe('the terms', () => {
    const notice = (html: string) =>
      inner(html, /<p class="terms">([\s\S]*?)<\/p>/)

    it("shows the app's notice with its links to the terms and the privacy policy", async () => {
      const { html } = await consentPage(CHATGPT)

      expect(text(notice(html))).toBe(
        'By continuing, you agree to our Terms of Service and Privacy Policy'
      )
      expect(Option.getOrElse(notice(html), () => '')).toContain(
        '<a href="https://withlily.app/en/terms" target="_blank" rel="noopener noreferrer">Terms of Service</a>'
      )
      expect(Option.getOrElse(notice(html), () => '')).toContain(
        '<a href="https://withlily.app/en/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>'
      )
      expect(html).toContain('No Lily account yet? The same link creates one.')
    })
  })

  describe("the browser's language", () => {
    const pageIn = (acceptLanguage: string) =>
      render(
        () =>
          Effect.succeedSome({
            client_id: CLIENT_ID,
            redirect_uris: [CHATGPT],
          }),
        { ...paramsFor(CHATGPT), scope: 'plants:read' },
        { 'accept-language': acceptLanguage }
      )

    it('writes the page in French for a browser that prefers French', async () => {
      const { html } = await pageIn('fr-FR,fr;q=0.9,en;q=0.8')

      expect(html).toContain('<html lang="fr">')
      expect(headline(html)).toBe('chatgpt.com veut accéder à vos plantes')
      expect(html).toContain(
        '<li>Lire vos plantes et vos pièces, leurs photos, leurs calendriers et leur historique de soins, ce qui est dû ou en retard, et chercher dans le catalogue de plantes <code>plants:read</code></li>'
      )
      expect(text(inner(html, /<p class="terms">([\s\S]*?)<\/p>/))).toBe(
        'En continuant, vous acceptez nos Conditions d&#39;utilisation et notre Politique de confidentialité'
      )
      expect(html).toContain('href="https://withlily.app/fr/terms"')
      expect(html).toContain('href="https://withlily.app/fr/privacy"')
      expect(html).toContain('<input type="hidden" name="language" value="fr">')
    })

    it.each([
      ['English first', 'en-US,fr;q=0.5', 'en'],
      ['French weighted above English', 'en;q=0.5, fr;q=0.9', 'fr'],
      ['a language Lily does not speak', 'de-DE,de;q=0.9', 'en'],
      ['French refused', 'fr;q=0', 'en'],
      ['an empty header', '', 'en'],
      ['German in France', 'de-FR', 'en'],
      ['a language whose code starts with fr', 'fro, fra', 'en'],
      ['French in Canada, in capitals', 'FR-CA', 'fr'],
      ['the first of equal weights', 'en, fr', 'en'],
      ['an entry without a weight over one with 0.9', 'en, fr;q=0.9', 'en'],
      ['a weight with three decimals', 'en;q=0.5, fr;q=0.501', 'fr'],
      ['any language above French', '*;q=0.5, fr;q=0.4', 'en'],
      ['an infinite weight, ignored', 'fr;q=1e999, en;q=0.5', 'en'],
      ['a weight that is not a number, ignored', 'fr;q=abc, en;q=0.5', 'en'],
      ['a weight above 1, ignored', 'fr;q=1.5, en;q=0.5', 'en'],
      ['a weight with four decimals, ignored', 'fr;q=0.9999, en;q=0.5', 'en'],
      ['a tag that is not a language range, ignored', 'en_US, fr;q=0.5', 'fr'],
      ['garbage around a valid entry', ';;;q=,,*;q=abc,fr;q=0.7', 'fr'],
      [
        'an entry with a parameter after its weight, ignored',
        'fr;q=0.9;x=1, en;q=0.5',
        'en',
      ],
    ])('picks %s', async (_, acceptLanguage, language) => {
      const { html } = await pageIn(acceptLanguage)

      expect(html).toContain(`<html lang="${language}">`)
      expect(html).toContain(
        `<input type="hidden" name="language" value="${language}">`
      )
      expect(html).toContain(`href="https://withlily.app/${language}/terms"`)
    })
  })
  describe('the words of the page', () => {
    const LANGUAGES: ReadonlyArray<LanguageCode> = ['en', 'fr']
    const pageFor = (redirectUri: string, language: LanguageCode) =>
      render(
        () =>
          Effect.succeedSome({
            client_id: CLIENT_ID,
            redirect_uris: [redirectUri],
          }),
        paramsFor(redirectUri),
        { 'accept-language': language }
      )

    type Text = readonly [name: string, text: string]

    /** Every text of `COPY` in `language`, with `info` for each hand-off. */
    const texts = (language: LanguageCode): ReadonlyArray<Text> => {
      const copy = COPY[language]
      return Array.flatMap(
        Record.toEntries(copy),
        ([key, value]): ReadonlyArray<Text> =>
          typeof value === 'function'
            ? Array.map(
                [copy.toWebsite, copy.toApp, copy.toLink],
                (handoff) => [`${key}(${handoff})`, value(handoff)]
              )
            : typeof value === 'string'
              ? [[key, value]]
              : Array.map(Record.toEntries(value), ([part, text]) => [
                  `${key}.${part}`,
                  text,
                ])
      )
    }

    it('has every text in both languages', () => {
      expect(Record.keys(COPY.fr)).toEqual(Record.keys(COPY.en))
      expect(Record.keys(COPY.fr.terms)).toEqual(Record.keys(COPY.en.terms))
    })

    it.each(LANGUAGES)(
      'writes each text of the %s table on a page in that language',
      async (language) => {
        const pages = await Promise.all([
          pageFor(CHATGPT, language),
          pageFor('http://localhost:6274/cb', language),
          pageFor(
            'cursor://anysphere.cursor-retrieval/oauth/callback',
            language
          ),
        ])
        const html = Array.map(pages, (page) => page.html).join('\n')

        const missing = Array.filter(
          texts(language),
          ([, text]) =>
            !html.includes(escapeHtml(text)) &&
            !html.includes(JSON.stringify(text))
        )
        expect(missing).toEqual([])
      }
    )

    it('writes no French text in English', () => {
      const english = new Set(Array.map(texts('en'), ([, text]) => text))
      expect(
        Array.filter(texts('fr'), ([, text]) => english.has(text))
      ).toEqual([])
    })

    it('lists the seven scopes in French on a French page', async () => {
      const { html } = await render(
        () =>
          Effect.succeedSome({
            client_id: CLIENT_ID,
            redirect_uris: [CHATGPT],
          }),
        paramsFor(CHATGPT),
        { 'accept-language': 'fr' }
      )

      for (const scope of SCOPES_SUPPORTED) {
        const text = LOCALIZED_SCOPE_DESCRIPTIONS.fr[scope]
        expect(html).toContain(
          `<li>${escapeHtml(text)} <code>${scope}</code></li>`
        )
        expect(text).not.toBe(LOCALIZED_SCOPE_DESCRIPTIONS.en[scope])
      }
    })

    /** The page without its style sheet: every word and attribute a person gets. */
    const pageWithoutStyle = async (language: LanguageCode) => {
      const { html } = await pageFor(CHATGPT, language)
      return html.replace(/<style>[\s\S]*?<\/style>/, '<style>…</style>')
    }

    it('renders the English page', async () => {
      expect(await pageWithoutStyle('en')).toMatchSnapshot()
    })

    it('renders the French page', async () => {
      expect(await pageWithoutStyle('fr')).toMatchSnapshot()
    })

    it.each(LANGUAGES)(
      'says in %s where each kind of destination sends the user',
      async (language) => {
        const describe = async (redirectUri: string) => {
          const { html } = await pageFor(redirectUri, language)
          return {
            headline: headline(html),
            details: details(html),
            handoff: handoff(html),
          }
        }

        expect({
          loopback: await describe('http://localhost:6274/cb'),
          link: await describe(
            'cursor://anysphere.cursor-retrieval/oauth/callback'
          ),
        }).toMatchSnapshot()
      }
    )
  })

  describe('the zone the form sends', () => {
    /** Runs the page's script against a document with only the form's fields. */
    const runScript = async (zone: string | undefined) => {
      const { html } = await consentPage(CHATGPT)
      const script = pipe(
        inner(html, /<script>([\s\S]*?)<\/script>/),
        Option.getOrElse(() => '')
      )
      const fields: Record<string, { value: string }> = {
        timezone: { value: '' },
      }
      const document = {
        getElementById: (id: string) =>
          fields[id] ?? { addEventListener: () => {}, style: {} },
      }
      const intl = {
        DateTimeFormat: () => ({ resolvedOptions: () => ({ timeZone: zone }) }),
      }
      new Function('document', 'Intl', script)(document, intl)
      return fields.timezone?.value
    }

    it("fills the hidden field with the browser's zone", async () => {
      expect(await runScript('Europe/Paris')).toBe('Europe/Paris')
    })

    it('leaves the field empty when the browser reports no zone', async () => {
      expect(await runScript(undefined)).toBe('')
    })
  })

  describe('what the form does with the answer', () => {
    /** Submits the page's form against a stub document and a stub /confirm. */
    const submit = async (answer: unknown) => {
      const { html } = await consentPage(CHATGPT)
      const script = pipe(
        inner(html, /<script>([\s\S]*?)<\/script>/),
        Option.getOrElse(() => '')
      )
      const sent = { style: { display: 'none' } }
      const form = {
        action: '/confirm',
        style: { display: 'block' },
        querySelector: () => ({ disabled: false, textContent: '' }),
        addEventListener: (_: string, listener: (e: unknown) => unknown) => {
          form.submitted = listener
        },
        submitted: (_: unknown): unknown => undefined,
      }
      const elements: Record<string, unknown> = {
        'login-form': form,
        'sent-message': sent,
        timezone: { value: '' },
      }
      const document = { getElementById: (id: string) => elements[id] }
      const assigned: Array<string> = []
      const location = { assign: (url: string) => assigned.push(url) }
      const fetch = async () => ({ ok: true, json: async () => answer })
      new Function(
        'document',
        'Intl',
        'fetch',
        'location',
        'FormData',
        'URLSearchParams',
        'alert',
        script
      )(document, Intl, fetch, location, class {}, URLSearchParams, () => {})
      await form.submitted({ preventDefault: () => {}, target: form })
      return { assigned, sentShown: sent.style.display === 'block' }
    }

    it('goes where the answer sends it, for a reviewer signed in at once', async () => {
      const redirect = `${CHATGPT}?code=auth-1&state=state-1`

      expect(await submit({ redirect })).toEqual({
        assigned: [redirect],
        sentShown: false,
      })
    })

    it('says a link was sent when the answer names nowhere to go', async () => {
      expect(await submit({ message: 'Magic link sent' })).toEqual({
        assigned: [],
        sentShown: true,
      })
    })
  })

  describe('a page that depends on the language', () => {
    it('tells caches that it varies with Accept-Language', async () => {
      const page = await consentPage(CHATGPT)
      const refused = await render(() => Effect.succeedNone, paramsFor(CHATGPT))

      expect([page.vary, refused.vary]).toEqual([
        'Accept-Language',
        'Accept-Language',
      ])
    })

    it.each([
      [
        'en',
        'Cannot connect to Lily',
        'Too many connections were started from this network. Try again later.',
      ],
      [
        'fr',
        'Connexion à Lily impossible',
        'Trop de connexions ont été lancées depuis ce réseau. Réessayez plus tard.',
      ],
    ])(
      'answers 429 in %s with the wait of the document fetch limit',
      async (language, heading, message) => {
        const headers = {
          'RateLimit-Policy': '"client-metadata-fetch";q=30;w=3600',
          RateLimit: '"client-metadata-fetch";a=0;w=3540',
          'Retry-After': '3540',
        }
        const response = await Effect.runPromise(
          consentHandler.pipe(
            Effect.provideService(
              HttpServerRequest.HttpServerRequest,
              HttpServerRequest.fromWeb(
                new Request(
                  `${SERVER_URL}/consent?${new URLSearchParams(paramsFor(CHATGPT))}`,
                  { headers: { 'accept-language': language } }
                )
              )
            ),
            Effect.provide(
              Layer.mergeAll(
                Layer.mock(OAuthService)({
                  getClient: () =>
                    Effect.fail(new TooManyDocumentFetches({ headers })),
                }),
                ConfigProvider.layer(
                  ConfigProvider.fromUnknown({ MCP_SERVER_URL: SERVER_URL })
                )
              )
            )
          )
        )
        const web = HttpServerResponse.toWeb(response)
        const html = await web.text()

        expect(web.status).toBe(429)
        expect({
          retryAfter: web.headers.get('retry-after'),
          rateLimit: web.headers.get('ratelimit'),
          vary: web.headers.get('vary'),
        }).toEqual({
          retryAfter: '3540',
          rateLimit: '"client-metadata-fetch";a=0;w=3540',
          vary: 'Accept-Language',
        })
        expect(html).toContain(`<html lang="${language}">`)
        expect(html).toContain(`<h2>${heading}</h2>`)
        expect(html).toContain(`<p>${escapeHtml(message)}</p>`)
      }
    )

    it.each([
      [
        'an unknown client',
        () => Effect.succeedNone,
        400,
        'Lily ne connaît pas cette app.',
      ],
      [
        'a failed lookup',
        () =>
          Effect.fail(
            new SqlError({
              reason: new UnknownError({
                cause: new Error('down'),
                message: 'down',
              }),
            })
          ),
        500,
        'Une erreur est survenue.',
      ],
    ] as const)(
      'refuses %s in French for a French browser',
      async (_, getClient, status, message) => {
        const page = await render(getClient, paramsFor(CHATGPT), {
          'accept-language': 'fr-FR',
        })

        expect(page.status).toBe(status)
        expect(page.html).toContain('<html lang="fr">')
        expect(page.html).toContain('<h2>Connexion à Lily impossible</h2>')
        expect(page.html).toContain(`<p>${escapeHtml(message)}</p>`)
        expect(page.html).toContain(
          '<p>Fermez cette fenêtre, puis réessayez.</p>'
        )
      }
    )
  })
})
