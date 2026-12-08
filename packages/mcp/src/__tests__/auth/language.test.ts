import { variesWithLanguage } from '@lily/mcp/auth/language'
import { HttpServerResponse } from 'effect/http'
import { describe, expect, it } from 'vitest'

const varyOf = (headers: Record<string, string>) =>
  HttpServerResponse.toWeb(
    variesWithLanguage(HttpServerResponse.text('page', { headers }))
  ).headers.get('vary')

describe('variesWithLanguage', () => {
  it.each([
    ['no Vary', {}, 'Accept-Language'],
    ['Vary: Origin', { vary: 'Origin' }, 'Origin, Accept-Language'],
    [
      'Vary that already lists it',
      { vary: 'Origin, accept-language' },
      'Origin, accept-language',
    ],
    ['Vary: *', { vary: '*' }, '*'],
  ])(
    'keeps what a response with %s already varies with',
    (_, headers, vary) => {
      expect(varyOf(headers)).toBe(vary)
    }
  )
})
