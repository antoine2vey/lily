import { parseAuthorizationRequest } from '@lily/mcp/auth/authorization-request'
import { errorPage, escapeHtml } from '@lily/mcp/auth/html'
import { browserLanguage, variesWithLanguage } from '@lily/mcp/auth/language'
import { REFUSALS, refusalOf } from '@lily/mcp/auth/refusals'
import { McpServerUrl } from '@lily/mcp/config'
import type { LanguageCode } from '@lily/shared'
import { LOCALIZED_SCOPE_DESCRIPTIONS, type Scope } from '@lily/shared/auth'
import { Array, Data, Effect, Option, pipe, String } from 'effect'
import { HttpServerRequest, HttpServerResponse } from 'effect/http'

/**
 * Where the authorization code goes, read from the validated redirect URI.
 * Only a loopback address over http or https is known to be on this device.
 * Any other scheme is opened by whatever app the device picks, which may
 * load a website, so the page shows that URI whole and describes none of it.
 */
type Destination = Data.TaggedEnum<{
  Website: { readonly lead: string; readonly end: string }
  Loopback: { readonly address: string }
  Link: { readonly uri: string }
}>
const Destination = Data.taggedEnum<Destination>()

const WEB_SCHEMES = new Set(['http:', 'https:'])
const DIGITS = /^\d+$/

// Index of the dot before the last `labels` labels of `host`, or -1. It scans
// back from the end, so a long host costs no more than its last labels.
const dotBefore = (host: string, labels: number, from = host.length): number =>
  labels === 0
    ? from
    : dotBefore(host, labels - 1, host.lastIndexOf('.', from - 1))

// The parser rejects a web host that ends in a number unless it is an IPv4
// address, and it writes that address as four numbers
const isIpv4 = (hostname: string) =>
  DIGITS.test(hostname.slice(dotBefore(hostname, 1) + 1))

const isLoopback = (hostname: string) =>
  hostname === 'localhost' ||
  hostname === '[::1]' ||
  (isIpv4(hostname) && pipe(hostname, String.startsWith('127.')))

// Without a public suffix list the owner's domain is unknown, but it always
// ends the host, so the last two labels get the weight and the rest is muted.
// An address has no owner's domain and a trailing dot is not a label.
const leadLength = (hostname: string) =>
  isIpv4(hostname)
    ? 0
    : dotBefore(hostname, pipe(hostname, String.endsWith('.')) ? 3 : 2) + 1

// Every part comes from the parser, which writes a URL in printable ASCII.
// A lookalike host shows as punycode and any other character as a %XX escape.
const toDestination = (redirectUri: string): Destination => {
  const url = new URL(redirectUri)
  if (!WEB_SCHEMES.has(url.protocol)) {
    return Destination.Link({ uri: url.href })
  }
  if (isLoopback(url.hostname)) {
    return Destination.Loopback({ address: url.host })
  }
  const cut = leadLength(url.hostname)
  return Destination.Website({
    lead: url.host.slice(0, cut),
    end: url.host.slice(cut),
  })
}

const LEGAL_BASE_URL = 'https://withlily.app'

/**
 * The text of the consent page in each language. The terms notice is the
 * app's own (`termsNotice` on its sign-in screen), linked to the same pages.
 */
export const COPY = {
  en: {
    title: 'Connect to Lily',
    wantsAccess: 'wants to access your plants',
    appOnDevice: 'An app on this device',
    anApp: 'An app',
    waitingAt: 'It is waiting at',
    linkLead: 'Lily will open this link, which the app chose:',
    linkWarning:
      'Your device picks the app that opens this link, and that app may load a website. Lily cannot check which app it is.',
    toWebsite: 'Lily will send you on to that website',
    toApp: 'Lily will hand the connection to that app',
    toLink: 'Lily will open that link',
    scopesLead: 'This connection will be able to:',
    emailLabel: 'Email address',
    emailPlaceholder: 'you@example.com',
    submit: 'Send magic link',
    sending: 'Sending...',
    sent: 'Check your email for a magic link.',
    sentNext: 'Click it to complete the connection.',
    info: (handoff: string) =>
      `A magic link will be sent to your email. Click it to connect, and ${handoff}.`,
    newAccount: 'No Lily account yet? The same link creates one.',
    terms: {
      before: 'By continuing, you agree to our ',
      terms: 'Terms of Service',
      between: ' and ',
      privacy: 'Privacy Policy',
    },
    failed: 'Something went wrong. Please try again.',
    offline: 'Network error. Please try again.',
  },
  fr: {
    title: 'Connexion à Lily',
    wantsAccess: 'veut accéder à vos plantes',
    appOnDevice: 'Une app sur cet appareil',
    anApp: 'Une app',
    waitingAt: 'Elle attend à l’adresse',
    linkLead: 'Lily ouvrira ce lien, choisi par l’app :',
    linkWarning:
      'Votre appareil choisit l’app qui ouvre ce lien, et cette app peut charger un site web. Lily ne peut pas vérifier de quelle app il s’agit.',
    toWebsite: 'Lily vous renverra vers ce site',
    toApp: 'Lily confiera la connexion à cette app',
    toLink: 'Lily ouvrira ce lien',
    scopesLead: 'Cette connexion pourra :',
    emailLabel: 'Adresse e-mail',
    emailPlaceholder: 'vous@exemple.com',
    submit: 'Envoyer le lien magique',
    sending: 'Envoi...',
    sent: 'Un lien magique vous attend dans votre boîte mail.',
    sentNext: 'Cliquez dessus pour terminer la connexion.',
    info: (handoff: string) =>
      `Un lien magique sera envoyé à votre adresse e-mail. Cliquez dessus pour vous connecter, et ${handoff}.`,
    newAccount: 'Pas encore de compte Lily ? Le même lien en crée un.',
    terms: {
      before: 'En continuant, vous acceptez nos ',
      terms: "Conditions d'utilisation",
      between: ' et notre ',
      privacy: 'Politique de confidentialité',
    },
    failed: 'Une erreur est survenue. Veuillez réessayer.',
    offline: 'Erreur réseau. Veuillez réessayer.',
  },
} satisfies Record<LanguageCode, unknown>

type Copy = (typeof COPY)[LanguageCode]

const describeDestination = (copy: Copy) =>
  Destination.$match({
    Website: ({ lead, end }) => ({
      headline: `<span class="host-lead">${escapeHtml(lead)}</span><strong>${escapeHtml(end)}</strong> ${escapeHtml(copy.wantsAccess)}`,
      detail: '',
      handoff: copy.toWebsite,
    }),
    Loopback: ({ address }) => ({
      headline: escapeHtml(`${copy.appOnDevice} ${copy.wantsAccess}`),
      detail: `<p class="detail">${escapeHtml(copy.waitingAt)} <strong>${escapeHtml(address)}</strong>.</p>`,
      handoff: copy.toApp,
    }),
    Link: ({ uri }) => ({
      headline: escapeHtml(`${copy.anApp} ${copy.wantsAccess}`),
      detail: `<p class="detail">${escapeHtml(copy.linkLead)}</p>
    <pre class="link">${escapeHtml(uri)}</pre>
    <p class="detail">${escapeHtml(copy.linkWarning)}</p>`,
      handoff: copy.toLink,
    }),
  })

const scopeList = (
  copy: Copy,
  language: LanguageCode,
  scopes: ReadonlyArray<Scope>
) => {
  const items = pipe(
    scopes,
    Array.map(
      (scope) =>
        `      <li>${escapeHtml(LOCALIZED_SCOPE_DESCRIPTIONS[language][scope])} <code>${escapeHtml(scope)}</code></li>`
    ),
    Array.join('\n')
  )
  return `<p class="scopes-lead">${escapeHtml(copy.scopesLead)}</p>
    <ul class="scopes">
${items}
    </ul>`
}

const termsNotice = (copy: Copy, language: LanguageCode) => {
  const link = (page: string, text: string) =>
    `<a href="${LEGAL_BASE_URL}/${language}/${page}" target="_blank" rel="noopener noreferrer">${escapeHtml(text)}</a>`
  return `<p class="terms">${escapeHtml(copy.terms.before)}${link('terms', copy.terms.terms)}${escapeHtml(copy.terms.between)}${link('privacy', copy.terms.privacy)}</p>`
}

/** A string as a JavaScript literal that cannot close the script element. */
const scriptString = (text: string) =>
  JSON.stringify(text).replace(/</g, '\\u003c')

/**
 * Renders the consent/login page for MCP OAuth flow.
 *
 * When a user connects an MCP client (e.g. Claude Desktop), the OAuth server
 * redirects here. The page validates the authorization request, then says
 * where the authorization will be sent. Registration is open to anyone, so
 * the page shows nothing the client registered except the parts of its
 * redirect URI. Query params from the OAuth flow are forwarded to the confirm
 * endpoint, which validates them again.
 */
export const consentHandler = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest
  const language = browserLanguage(request.headers['accept-language'])
  const refusals = REFUSALS[language]
  const refusal = (message: string, status: number) =>
    errorPage({ language, heading: refusals.heading, message, status })

  const response = yield* consentPage(request, language).pipe(
    Effect.catchTags({
      OAuthError: (err) =>
        Effect.succeed(
          errorPage({
            language,
            heading: refusals.heading,
            message: refusalOf(language, err),
            detail: Option.some(err.error_description),
          })
        ),
      TooManyDocumentFetches: ({ headers }) =>
        Effect.succeed(
          HttpServerResponse.setHeaders(
            refusal(refusals.tooManyFetches, 429),
            headers
          )
        ),
      SqlError: () => Effect.succeed(refusal(refusals.failed, 500)),
    })
  )
  return variesWithLanguage(response)
}).pipe(Effect.withSpan('MCP.consent'))

const consentPage = (
  request: HttpServerRequest.HttpServerRequest,
  language: LanguageCode
) =>
  Effect.gen(function* () {
    const serverUrl = yield* McpServerUrl
    const url = new URL(request.url, serverUrl)
    const qs = url.searchParams

    const authorization = yield* parseAuthorizationRequest(qs)
    const copy = COPY[language]
    const { headline, detail, handoff } = describeDestination(copy)(
      toDestination(authorization.redirectUri)
    )

    return HttpServerResponse.html(`<!DOCTYPE html>
<html lang="${language}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(copy.title)}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: #f5f5f0;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      padding: 1rem;
    }
    .card {
      background: white;
      border-radius: 16px;
      padding: 2.5rem;
      max-width: 420px;
      width: 100%;
      box-shadow: 0 2px 12px rgba(0,0,0,0.08);
      overflow-wrap: anywhere;
    }
    .logo { font-size: 2.5rem; margin-bottom: 0.5rem; }
    h1 { font-size: 1.25rem; font-weight: 600; margin-bottom: 0.5rem; }
    .host-lead { font-weight: 400; color: #777; }
    h1 strong { display: inline-block; }
    .detail { font-size: 0.9rem; margin-bottom: 0.5rem; }
    .link {
      font-size: 0.85rem;
      background: #f5f5f0;
      border: 1px solid #ddd;
      border-radius: 8px;
      padding: 0.75rem;
      margin-bottom: 0.5rem;
      white-space: break-spaces;
      line-break: anywhere;
    }
    .scopes-lead { font-size: 0.9rem; font-weight: 500; margin-top: 1rem; }
    .scopes { font-size: 0.85rem; color: #444; margin: 0.5rem 0 0 1.25rem; line-height: 1.4; }
    .scopes li { margin-bottom: 0.35rem; }
    .scopes code { font-size: 0.75rem; color: #777; }
    form { margin-top: 1.5rem; }
    label { display: block; font-weight: 500; font-size: 0.875rem; margin-bottom: 0.5rem; }
    input[type="email"] {
      width: 100%;
      padding: 0.75rem 1rem;
      border: 1px solid #ddd;
      border-radius: 8px;
      font-size: 1rem;
      margin-bottom: 1rem;
      outline: none;
      transition: border-color 0.2s;
    }
    input[type="email"]:focus { border-color: #4CAF50; }
    button {
      width: 100%;
      padding: 0.75rem;
      background: #4CAF50;
      color: white;
      border: none;
      border-radius: 8px;
      font-size: 1rem;
      font-weight: 500;
      cursor: pointer;
      transition: background 0.2s;
    }
    button:hover { background: #43A047; }
    .info {
      margin-top: 1rem;
      padding: 0.75rem;
      background: #f0f7f0;
      border-radius: 8px;
      font-size: 0.8rem;
      color: #555;
    }
    #sent-message {
      display: none;
      text-align: center;
      padding: 1.5rem 0;
    }
    #sent-message .check { font-size: 3rem; margin-bottom: 0.5rem; }
    #sent-message p { color: #444; line-height: 1.5; }
    .new-account { margin-top: 0.75rem; font-size: 0.8rem; color: #555; }
    .terms { margin-top: 1rem; font-size: 0.7rem; color: #777; text-align: center; line-height: 1.4; }
    .terms a { color: inherit; }
  </style>
</head>
<body>
  <div class="card">
    <div class="logo">&#127793;</div>
    <h1>${headline}</h1>
    ${detail}
    ${scopeList(copy, language, authorization.scopes)}

    <form id="login-form" action="/confirm?${escapeHtml(qs.toString())}" method="POST">
      <label for="email">${escapeHtml(copy.emailLabel)}</label>
      <input type="email" id="email" name="email" placeholder="${escapeHtml(copy.emailPlaceholder)}" required autocomplete="email">
      <input type="hidden" name="language" value="${language}">
      <input type="hidden" id="timezone" name="timezone" value="">
      <button type="submit">${escapeHtml(copy.submit)}</button>
    </form>

    <div id="sent-message">
      <div class="check">&#9989;</div>
      <p>${escapeHtml(copy.sent)}<br>${escapeHtml(copy.sentNext)}</p>
    </div>

    <div class="info">
      ${escapeHtml(copy.info(handoff))}
    </div>
    <p class="new-account">${escapeHtml(copy.newAccount)}</p>
    ${termsNotice(copy, language)}
  </div>

  <script>
    try {
      document.getElementById('timezone').value =
        Intl.DateTimeFormat().resolvedOptions().timeZone || ''
    } catch {}

    document.getElementById('login-form').addEventListener('submit', async (e) => {
      e.preventDefault()
      const form = e.target
      const button = form.querySelector('button')
      button.disabled = true
      button.textContent = ${scriptString(copy.sending)}

      try {
        const res = await fetch(form.action, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams(new FormData(form)),
        })

        if (res.ok) {
          const data = await res.json().catch(() => ({}))
          if (data.redirect) {
            location.assign(data.redirect)
            return
          }
          form.style.display = 'none'
          document.getElementById('sent-message').style.display = 'block'
        } else {
          const data = await res.json().catch(() => ({}))
          alert(data.error || ${scriptString(copy.failed)})
          button.disabled = false
          button.textContent = ${scriptString(copy.submit)}
        }
      } catch {
        alert(${scriptString(copy.offline)})
        button.disabled = false
        button.textContent = ${scriptString(copy.submit)}
      }
    })
  </script>
</body>
</html>`)
  })
