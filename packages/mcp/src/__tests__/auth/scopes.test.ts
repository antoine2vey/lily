import { grantScopes } from '@lily/mcp/auth/scopes'
import { Option } from 'effect'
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

describe('grantScopes', () => {
  it.each([null, '', '  '])(
    'grants all seven scopes when none is requested (%j)',
    (requested) => {
      expect(grantScopes(requested)).toEqual(Option.some(TAXONOMY))
    }
  )

  it('grants exactly the requested supported scopes', () => {
    expect(grantScopes('plants:read  knowledge:read plants:read')).toEqual(
      Option.some(['plants:read', 'knowledge:read'])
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
