import {
  type ClientKind,
  clientKindOf,
  Decision,
  decide,
  httpChallengeOf,
  Target,
  TokenState,
  targetsOf,
  wwwAuthenticate,
} from '@lily/mcp/auth/challenge'
import { Option } from 'effect'
import { describe, expect, it } from 'vitest'

const METADATA = 'https://mcp.test/.well-known/oauth-protected-resource'
const PLANT_URI = 'plant://3f2b8c1e-5d4a-4b7e-9c0d-1a2b3c4d5e6f'

const TARGETS = {
  open: Target.Open(),
  care_plant: Target.Tool({ name: 'care_plant', scope: 'plants:write' }),
  plant: Target.Resource({ uri: PLANT_URI, scope: 'plants:read' }),
}

const TOKENS = {
  missing: TokenState.Missing(),
  unknown: TokenState.Unknown(),
  expired: TokenState.Expired(),
  noApiSession: TokenState.NoApiSession(),
  apiSessionEnded: TokenState.ApiSessionEnded(),
  noScopes: TokenState.Valid({ scopes: [] }),
  knowledge: TokenState.Valid({ scopes: ['knowledge:read'] }),
  read: TokenState.Valid({ scopes: ['plants:read'] }),
  readWrite: TokenState.Valid({ scopes: ['plants:read', 'plants:write'] }),
}

type Outcome = Decision['_tag']

const header = (decision: Decision) => {
  if (decision._tag === 'Allow') throw new Error('the request was allowed')
  return wwwAuthenticate(decision, METADATA)
}

// One row per target and token state: the outcome for a standard client, then for ChatGPT.
const OUTCOMES: ReadonlyArray<
  readonly [keyof typeof TARGETS, keyof typeof TOKENS, Outcome, Outcome]
> = [
  ['open', 'missing', 'Challenge401', 'Challenge401'],
  ['open', 'unknown', 'Challenge401', 'Challenge401'],
  ['open', 'expired', 'Challenge401', 'Challenge401'],
  ['open', 'noApiSession', 'Allow', 'Allow'],
  ['open', 'apiSessionEnded', 'Allow', 'Allow'],
  ['open', 'noScopes', 'Allow', 'Allow'],
  ['open', 'knowledge', 'Allow', 'Allow'],
  ['open', 'read', 'Allow', 'Allow'],
  ['open', 'readWrite', 'Allow', 'Allow'],
  ['care_plant', 'missing', 'Challenge401', 'Challenge401'],
  ['care_plant', 'unknown', 'Challenge401', 'Challenge401'],
  ['care_plant', 'expired', 'Challenge401', 'Challenge401'],
  ['care_plant', 'noApiSession', 'Challenge401', 'Challenge401'],
  ['care_plant', 'apiSessionEnded', 'Challenge401', 'Challenge401'],
  ['care_plant', 'noScopes', 'Challenge403', 'MetaChallenge'],
  ['care_plant', 'knowledge', 'Challenge403', 'MetaChallenge'],
  ['care_plant', 'read', 'Challenge403', 'MetaChallenge'],
  ['care_plant', 'readWrite', 'Allow', 'Allow'],
  ['plant', 'missing', 'Challenge401', 'Challenge401'],
  ['plant', 'unknown', 'Challenge401', 'Challenge401'],
  ['plant', 'expired', 'Challenge401', 'Challenge401'],
  ['plant', 'noApiSession', 'Challenge401', 'Challenge401'],
  ['plant', 'apiSessionEnded', 'Challenge401', 'Challenge401'],
  ['plant', 'noScopes', 'Challenge403', 'Challenge403'],
  ['plant', 'knowledge', 'Challenge403', 'Challenge403'],
  ['plant', 'read', 'Allow', 'Allow'],
  ['plant', 'readWrite', 'Allow', 'Allow'],
]

describe('decide', () => {
  it('has a row for every target and token state', () => {
    expect(OUTCOMES).toHaveLength(
      Object.keys(TARGETS).length * Object.keys(TOKENS).length
    )
  })

  it.each(OUTCOMES)(
    'answers %s with a %s token: %s, and %s for ChatGPT',
    (target, token, standard, chatgpt) => {
      const outcome = (kind: ClientKind) =>
        decide(TARGETS[target], TOKENS[token], kind)._tag

      expect([outcome('standard'), outcome('chatgpt')]).toEqual([
        standard,
        chatgpt,
      ])
    }
  )

  it('lists the granted scopes and the missing one, in registry order', () => {
    expect(decide(TARGETS.care_plant, TOKENS.read, 'standard')).toEqual(
      Decision.Challenge403({
        scope: ['plants:read', 'plants:write'],
        description:
          'The care_plant tool needs the plants:write scope, which this connection was not granted.',
      })
    )
    expect(decide(TARGETS.plant, TOKENS.knowledge, 'chatgpt')).toMatchObject({
      scope: ['plants:read', 'knowledge:read'],
    })
  })

  it('gives ChatGPT the scopes a standard client gets', () => {
    expect(decide(TARGETS.care_plant, TOKENS.read, 'chatgpt')).toEqual({
      ...decide(TARGETS.care_plant, TOKENS.read, 'standard'),
      _tag: 'MetaChallenge',
    })
  })
})

describe('wwwAuthenticate', () => {
  it('names only the metadata when the request has no token', () => {
    expect(header(decide(TARGETS.open, TOKENS.missing, 'standard'))).toBe(
      `Bearer resource_metadata="${METADATA}"`
    )
  })

  it.each([
    ['unknown', 'The access token is unknown or was revoked.'],
    ['expired', 'The access token expired.'],
    ['noApiSession', 'This connection has no Lily session. Sign in again.'],
    [
      'apiSessionEnded',
      'The Lily session behind this connection ended. Sign in again.',
    ],
  ] as const)('says invalid_token for a %s token', (token, description) => {
    expect(header(decide(TARGETS.care_plant, TOKENS[token], 'standard'))).toBe(
      `Bearer error="invalid_token", error_description="${description}", resource_metadata="${METADATA}"`
    )
  })

  it('says insufficient_scope with every scope the connection needs', () => {
    expect(header(decide(TARGETS.care_plant, TOKENS.read, 'standard'))).toBe(
      `Bearer error="insufficient_scope", error_description="The care_plant tool needs the plants:write scope, which this connection was not granted.", scope="plants:read plants:write", resource_metadata="${METADATA}"`
    )
  })
})

describe('targetsOf', () => {
  const call = (name: string) => ({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name, arguments: {} },
  })
  const read = (uri: string) => ({
    jsonrpc: '2.0',
    id: 1,
    method: 'resources/read',
    params: { uri },
  })

  it.each([
    ['list_plants', 'plants:read'],
    ['get_plant_details', 'plants:read'],
    ['get_care_tasks', 'plants:read'],
    ['get_overdue_plants', 'plants:read'],
    ['care_plant', 'plants:write'],
    ['create_plant', 'plants:write'],
    ['ask_plant_question', 'knowledge:read'],
  ] as const)('reads a call of %s as needing %s', (name, scope) => {
    expect(targetsOf(call(name))).toEqual([Target.Tool({ name, scope })])
  })

  it.each([PLANT_URI, 'care-schedule://today'])(
    'reads %s as needing plants:read',
    (uri) => {
      expect(targetsOf(read(uri))).toEqual([
        Target.Resource({ uri, scope: 'plants:read' }),
      ])
    }
  )

  it.each([
    ['initialize', { jsonrpc: '2.0', id: 1, method: 'initialize' }],
    ['tools/list', { jsonrpc: '2.0', id: 1, method: 'tools/list' }],
    ['a notification', { jsonrpc: '2.0', method: 'notifications/initialized' }],
    ['a widget template', read('ui://widget/plant-list')],
    ['a tool the server does not have', call('drop_database')],
    ['a call without a name', { method: 'tools/call', params: {} }],
    ['a body that is not a message', 'tools/call'],
    ['no body', null],
  ])('reads %s as open', (_label, message) => {
    expect(targetsOf(message)).toEqual([Target.Open()])
  })

  it('reads one target per message of a batch', () => {
    expect(
      targetsOf([
        call('list_plants'),
        { method: 'tools/list' },
        read(PLANT_URI),
      ])
    ).toEqual([
      Target.Tool({ name: 'list_plants', scope: 'plants:read' }),
      Target.Open(),
      Target.Resource({ uri: PLANT_URI, scope: 'plants:read' }),
    ])
  })
})

describe('httpChallengeOf', () => {
  const allow = Decision.Allow()
  const unauthorized = decide(TARGETS.open, TOKENS.expired, 'standard')
  const needsWrite = decide(TARGETS.care_plant, TOKENS.knowledge, 'standard')
  const needsRead = decide(TARGETS.plant, TOKENS.knowledge, 'standard')
  const inResult = decide(TARGETS.care_plant, TOKENS.knowledge, 'chatgpt')

  it('lets a request through when no message is refused over HTTP', () => {
    expect(httpChallengeOf([allow, inResult, allow])).toEqual(Option.none())
  })

  it('answers 401 before 403', () => {
    expect(httpChallengeOf([needsWrite, unauthorized])).toEqual(
      Option.some(unauthorized)
    )
  })

  it('merges the scopes of every refused message of a batch', () => {
    expect(httpChallengeOf([allow, needsWrite, needsRead])).toEqual(
      Option.some(
        Decision.Challenge403({
          scope: ['plants:read', 'plants:write', 'knowledge:read'],
          description:
            'The care_plant tool needs the plants:write scope, which this connection was not granted.',
        })
      )
    )
  })
})

describe('clientKindOf', () => {
  it.each([
    [['https://chatgpt.com/connector_platform_oauth_redirect'], 'chatgpt'],
    [['https://sub.chatgpt.com/cb'], 'chatgpt'],
    [['http://127.0.0.1:1/cb', 'https://chatgpt.com/cb'], 'chatgpt'],
    [['https://claude.ai/api/mcp/auth_callback'], 'standard'],
    [['https://notchatgpt.com/cb'], 'standard'],
    [['https://chatgpt.com.evil.example/cb'], 'standard'],
    [['https://evil.example/chatgpt.com'], 'standard'],
    [['myagent://chatgpt.com.callback', 'not a uri'], 'standard'],
    [[], 'standard'],
  ] as const)('reads %j as %s', (redirectUris, kind) => {
    expect(clientKindOf(redirectUris)).toBe(kind)
  })
})
