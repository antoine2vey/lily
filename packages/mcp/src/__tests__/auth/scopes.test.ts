import { grantScopes } from '@lily/mcp/auth/scopes'
import { SCOPES_SUPPORTED, Scope } from '@lily/shared/auth'
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

const TAXONOMY = [
  'plants:read',
  'plants:write',
  'plants:delete',
  'photos:write',
  'knowledge:read',
  'account:read',
  'account:write',
]

describe('SCOPES_SUPPORTED', () => {
  it('is the approved scope taxonomy', () => {
    expect(SCOPES_SUPPORTED).toEqual(TAXONOMY)
  })
})

describe('Scope', () => {
  const decode = Schema.decodeUnknownOption(Scope)

  it.each(TAXONOMY)('parses %s', (scope) => {
    expect(decode(scope)).toEqual(Option.some(scope))
  })

  it.each(['admin:all', 'plants:read plants:write', '', 42])(
    'rejects %j',
    (input) => {
      expect(decode(input)).toEqual(Option.none())
    }
  )
})

describe('grantScopes', () => {
  it.each([null, '', '  '])(
    'grants all seven scopes when none is requested (%j)',
    (requested) => {
      expect(grantScopes(requested)).toEqual(Option.some(TAXONOMY))
    }
  )

  it.each(TAXONOMY)('grants %s on its own', (scope) => {
    expect(grantScopes(scope)).toEqual(Option.some([scope]))
  })

  it('grants exactly the requested supported scopes', () => {
    expect(grantScopes('plants:read  knowledge:read plants:read')).toEqual(
      Option.some(['plants:read', 'knowledge:read'])
    )
  })

  it('grants a subset that mixes old and new scopes', () => {
    expect(grantScopes('plants:read account:read')).toEqual(
      Option.some(['plants:read', 'account:read'])
    )
  })

  it.each([
    'plants:read admin',
    'plants:read admin:all',
    'account:delete',
    'photos:read',
    'Plants:Read',
  ])('rejects a request naming an unsupported scope (%j)', (requested) => {
    expect(grantScopes(requested)).toEqual(Option.none())
  })
})
