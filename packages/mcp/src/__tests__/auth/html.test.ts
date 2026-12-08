import { errorPage, escapeHtml } from '@lily/mcp/auth/html'
import { Option } from 'effect'
import { HttpServerResponse } from 'effect/http'
import { describe, expect, it } from 'vitest'

describe('escapeHtml', () => {
  it('escapes every occurrence of the five characters HTML reads as markup', () => {
    expect(escapeHtml(`<a href="x">Tom & 'Jerry'</a> & <b title="y">`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;Tom &amp; &#39;Jerry&#39;&lt;/a&gt; &amp; &lt;b title=&quot;y&quot;&gt;'
    )
  })
})

describe('errorPage', () => {
  it('escapes its heading and its message and answers 400', async () => {
    const response = errorPage({
      language: 'en',
      heading: '<b>Stop</b>',
      message: '<i>Not & "this"</i>',
      detail: Option.some('<u>x</u>'),
    })
    const html = await HttpServerResponse.toWeb(response).text()

    expect(response.status).toBe(400)
    expect(html).toContain('<h2>&lt;b&gt;Stop&lt;/b&gt;</h2>')
    expect(html).toContain(
      '<p>&lt;i&gt;Not &amp; &quot;this&quot;&lt;/i&gt;</p>'
    )
    expect(html).toContain('<p><code>&lt;u&gt;x&lt;/u&gt;</code></p>')
    expect(html).toContain('<p>Please close this window and try again.</p>')
  })

  it('writes the page in the language it is given', async () => {
    const html = await HttpServerResponse.toWeb(
      errorPage({ language: 'fr', heading: 'Échec', message: 'Plus tard' })
    ).text()

    expect(html).toContain('<html lang="fr">')
    expect(html).toContain('<p>Fermez cette fenêtre, puis réessayez.</p>')
    expect(html).not.toContain('<code>')
  })

  it('lays the page out at the width of the device, as the consent page does', async () => {
    const html = await HttpServerResponse.toWeb(
      errorPage({ language: 'en', heading: 'Failed', message: 'Later' })
    ).text()

    expect(html).toMatch(
      /<head>.*<meta name="viewport" content="width=device-width, initial-scale=1.0">.*<\/head>/s
    )
  })

  it('answers with the status it is given, as UTF-8 HTML', () => {
    const web = HttpServerResponse.toWeb(
      errorPage({
        language: 'en',
        heading: 'Failed',
        message: 'Later',
        status: 500,
      })
    )

    expect(web.status).toBe(500)
    expect(web.headers.get('content-type')).toBe('text/html; charset=utf-8')
  })
})
