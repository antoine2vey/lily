import type { LanguageCode } from '@lily/shared'
import { Option } from 'effect'
import { HttpServerResponse } from 'effect/http'

export const escapeHtml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

const CLOSING = {
  en: 'Please close this window and try again.',
  fr: 'Fermez cette fenêtre, puis réessayez.',
} satisfies Record<LanguageCode, string>

/**
 * A sign-in page that says why the sign-in stopped, in `language`. `detail`
 * is the protocol's own description, for whoever wrote the app.
 */
export const errorPage = ({
  language,
  heading,
  message,
  detail = Option.none(),
  status = 400,
}: {
  readonly language: LanguageCode
  readonly heading: string
  readonly message: string
  readonly detail?: Option.Option<string>
  readonly status?: number
}) =>
  HttpServerResponse.text(
    `<!DOCTYPE html>
<html lang="${language}"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="font-family:sans-serif;padding:2rem;text-align:center">
      <h2>${escapeHtml(heading)}</h2>
      <p>${escapeHtml(message)}</p>${Option.match(detail, {
        onNone: () => '',
        onSome: (text) => `\n      <p><code>${escapeHtml(text)}</code></p>`,
      })}
      <p>${CLOSING[language]}</p>
</body></html>`,
    {
      status,
      contentType: 'text/html; charset=utf-8',
    }
  )
