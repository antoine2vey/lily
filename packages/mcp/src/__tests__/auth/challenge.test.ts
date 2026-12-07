import { MCP_URL, SERVER_URL, startApp } from '@lily/mcp/__tests__/app'
import {
  type ClientKind,
  clientKindOf,
  Decision,
  decide,
  httpChallengeOf,
  MalformedChallenge,
  Target,
  TokenState,
  targetsOf,
  wwwAuthenticate,
} from '@lily/mcp/auth/challenge'
import {
  FIXED_RESOURCES,
  fixedResource,
  RESOURCE_TEMPLATES,
} from '@lily/mcp/resources/registry'
import { SCOPES_SUPPORTED } from '@lily/shared/auth'
import { Effect, Option, Result } from 'effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const METADATA = 'https://mcp.test/.well-known/oauth-protected-resource'
const PLANT_ID = '3f2b8c1e-5d4a-4b7e-9c0d-1a2b3c4d5e6f'
const PLANT_URI = `plant://${PLANT_ID}`

const NEEDS_READ =
  'The plant resource needs the plants:read scope, which this connection was not granted.'

const TARGETS = {
  open: Target.Open(),
  care_plant: Target.Tool({ name: 'care_plant', scope: 'plants:write' }),
  plant: Target.Resource({ name: 'plant', scope: 'plants:read' }),
}

const TOKENS = {
  missing: TokenState.Missing(),
  unknown: TokenState.Unknown(),
  expired: TokenState.Expired(),
  noApiSession: TokenState.NoApiSession(),
  apiSessionEnded: TokenState.ApiSessionEnded(),
  noScopes: TokenState.Valid({ scopes: [], usable: [] }),
  knowledge: TokenState.Valid({
    scopes: ['knowledge:read'],
    usable: ['knowledge:read'],
  }),
  read: TokenState.Valid({ scopes: ['plants:read'], usable: ['plants:read'] }),
  readWrite: TokenState.Valid({
    scopes: ['plants:read', 'plants:write'],
    usable: ['plants:read', 'plants:write'],
  }),
  // An older token of a client whose later authorization narrowed the API session.
  narrowedSession: TokenState.Valid({
    scopes: ['plants:read', 'plants:write', 'knowledge:read'],
    usable: ['plants:read'],
  }),
}

type Outcome = Decision['_tag']

const header = (decision: Decision) => {
  if (decision._tag === 'Allow') throw new Error('the request was allowed')
  return Result.getOrThrow(wwwAuthenticate(decision, METADATA))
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
  ['open', 'narrowedSession', 'Allow', 'Allow'],
  ['care_plant', 'missing', 'Challenge401', 'Challenge401'],
  ['care_plant', 'unknown', 'Challenge401', 'Challenge401'],
  ['care_plant', 'expired', 'Challenge401', 'Challenge401'],
  ['care_plant', 'noApiSession', 'Challenge401', 'Challenge401'],
  ['care_plant', 'apiSessionEnded', 'Challenge401', 'Challenge401'],
  ['care_plant', 'noScopes', 'Challenge403', 'MetaChallenge'],
  ['care_plant', 'knowledge', 'Challenge403', 'MetaChallenge'],
  ['care_plant', 'read', 'Challenge403', 'MetaChallenge'],
  ['care_plant', 'readWrite', 'Allow', 'Allow'],
  ['care_plant', 'narrowedSession', 'Challenge403', 'MetaChallenge'],
  ['plant', 'missing', 'Challenge401', 'Challenge401'],
  ['plant', 'unknown', 'Challenge401', 'Challenge401'],
  ['plant', 'expired', 'Challenge401', 'Challenge401'],
  ['plant', 'noApiSession', 'Challenge401', 'Challenge401'],
  ['plant', 'apiSessionEnded', 'Challenge401', 'Challenge401'],
  ['plant', 'noScopes', 'Challenge403', 'Challenge403'],
  ['plant', 'knowledge', 'Challenge403', 'Challenge403'],
  ['plant', 'read', 'Allow', 'Allow'],
  ['plant', 'readWrite', 'Allow', 'Allow'],
  ['plant', 'narrowedSession', 'Allow', 'Allow'],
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
    expect(decide(TARGETS.plant, TOKENS.knowledge, 'chatgpt')).toEqual(
      Decision.Challenge403({
        scope: ['plants:read', 'knowledge:read'],
        description: NEEDS_READ,
      })
    )
  })

  it('asks again for every scope of the token when its API session lacks one', () => {
    expect(
      decide(TARGETS.care_plant, TOKENS.narrowedSession, 'standard')
    ).toEqual(
      Decision.Challenge403({
        scope: ['plants:read', 'plants:write', 'knowledge:read'],
        description:
          'The care_plant tool needs the plants:write scope, which the Lily session of this connection does not carry.',
      })
    )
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

  it.each([
    ['a quote', 'https://mcp.test/"'],
    ['a backslash', 'https://mcp.test/\\'],
    ['a line break', 'https://mcp.test/\r\nX-Evil: 1'],
    ['a NUL', 'https://mcp.test/\u0000'],
    ['a character outside ASCII', 'https://mcp.test/\u20ac'],
  ])('fails, and does not throw, on a value with %s', (_label, metadata) => {
    expect(
      wwwAuthenticate(
        Decision.Challenge401({ description: Option.none() }),
        metadata
      )
    ).toEqual(
      Result.fail(new MalformedChallenge({ parameter: 'resource_metadata' }))
    )
  })
})

describe('the resource registry', () => {
  it('registers only a resource it gives a scope, or tsc fails', () => {
    const register = () =>
      // @ts-expect-error `notes` is not in FIXED_RESOURCES, so it has no scope
      fixedResource('notes', {
        name: 'Notes',
        description: 'A resource nobody gave a scope',
        mimeType: 'text/plain',
        content: Effect.succeed('notes'),
      })

    expect(register).toThrow(TypeError)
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
    ['list_rooms', 'plants:read'],
    ['get_care_history', 'plants:read'],
    ['search_plant_catalog', 'plants:read'],
    ['get_vacation', 'account:read'],
    ['get_account', 'account:read'],
    ['update_plant', 'plants:write'],
    ['create_room', 'plants:write'],
    ['set_vacation', 'account:write'],
    ['update_reminders', 'account:write'],
    ['mark_plant_dead', 'plants:delete'],
    ['undo_care_log', 'plants:delete'],
    ['delete_plant', 'plants:delete'],
    ['identify_plant', 'photos:write'],
  ] as const)('reads a call of %s as needing %s', (name, scope) => {
    expect(targetsOf(call(name))).toEqual([Target.Tool({ name, scope })])
  })

  it.each([
    [PLANT_URI, 'plant'],
    ['care-schedule://today', 'care-schedule'],
  ] as const)(
    'reads %s as the %s resource, which needs plants:read',
    (uri, name) => {
      expect(targetsOf(read(uri))).toEqual([
        Target.Resource({ name, scope: 'plants:read' }),
      ])
    }
  )

  it.each([
    ['initialize', { jsonrpc: '2.0', id: 1, method: 'initialize' }],
    ['tools/list', { jsonrpc: '2.0', id: 1, method: 'tools/list' }],
    ['a notification', { jsonrpc: '2.0', method: 'notifications/initialized' }],
    ['a widget template', read('ui://widget/plant-list')],
    ['a resource the server does not have', read('notes://today')],
    ['a tool the server does not have', call('drop_database')],
    ['a tool named like an object method', call('constructor')],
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
      Target.Resource({ name: 'plant', scope: 'plants:read' }),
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

const SERVER_METADATA = `${SERVER_URL}/.well-known/oauth-protected-resource`
const NEEDS_WRITE =
  'The care_plant tool needs the plants:write scope, which this connection was not granted.'
const READ_CHALLENGE = `Bearer error="insufficient_scope", error_description="${NEEDS_READ}", scope="plants:read knowledge:read", resource_metadata="${SERVER_METADATA}"`
const WRITE_CHALLENGE = `Bearer error="insufficient_scope", error_description="${NEEDS_WRITE}", scope="plants:read plants:write", resource_metadata="${SERVER_METADATA}"`

// Every way to write a plant URI that the resource router of effect/ai
// accepts: it collapses slashes, drops a trailing one and a query, and
// decodes percent escapes.
const SERVED_PLANT_SPELLINGS = [
  PLANT_URI,
  `plant:/${PLANT_ID}`,
  `plant:///${PLANT_ID}`,
  `/plant://${PLANT_ID}`,
  `//plant:/${PLANT_ID}`,
  `%70lant://${PLANT_ID}`,
  `plant://${PLANT_ID}/`,
  `plant://${PLANT_ID}?x=1`,
  `plant://%33${PLANT_ID.slice(1)}`,
]

const UNSERVED_PLANT_SPELLINGS = [
  `PLANT://${PLANT_ID}`,
  `plant:${PLANT_ID}`,
  `plant%3A//${PLANT_ID}`,
  ` plant://${PLANT_ID}`,
  `plant://${PLANT_ID}/photos`,
  'plant://%E0%A4%A',
  'care-schedule:/today',
  'care-schedule://today/',
  'care-schedule://Today',
]

const callTool = (
  name: string,
  args: Record<string, unknown> = {},
  id = 1
) => ({
  jsonrpc: '2.0',
  id,
  method: 'tools/call',
  params: { name, arguments: args },
})
const readResource = (uri: string) => ({
  jsonrpc: '2.0',
  id: 1,
  method: 'resources/read',
  params: { uri },
})
const LIST_TOOLS = { jsonrpc: '2.0', id: 1, method: 'tools/list' }

describe('the MCP endpoint', () => {
  let app: ReturnType<typeof startApp>
  let session: Record<string, string>

  beforeEach(async () => {
    app = startApp()
    session = await app.openSession('token-all')
  })

  afterEach(() => app.dispose())

  const expectChallenge = async (
    response: Response,
    status: number,
    code: string,
    challenge: string
  ) => {
    expect({
      status: response.status,
      challenge: response.headers.get('www-authenticate'),
      type: response.headers.get('content-type'),
    }).toEqual({ status, challenge, type: 'application/problem+json' })
    expect(await response.json()).toMatchObject({ status, code })
  }

  describe('answers 401', () => {
    it.each([
      ['no Authorization header', null],
      ['a scheme that is not Bearer', 'Basic dXNlcjpwYXNz'],
    ])('to tools/list with %s', async (_label, authorization) => {
      const response = await app.handler(
        new Request(MCP_URL, {
          method: 'POST',
          headers: {
            ...(authorization === null ? {} : { authorization }),
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify(LIST_TOOLS),
        })
      )

      await expectChallenge(
        response,
        401,
        'unauthorized',
        `Bearer resource_metadata="${SERVER_METADATA}"`
      )
    })

    it.each([
      [
        'a token the server never issued, or revoked',
        'not-a-token',
        'The access token is unknown or was revoked.',
      ],
      ['an expired token', 'token-expired', 'The access token expired.'],
    ])('to tools/list with %s', async (_label, token, description) => {
      await expectChallenge(
        await app.post(token, LIST_TOOLS, session),
        401,
        'invalid_token',
        `Bearer error="invalid_token", error_description="${description}", resource_metadata="${SERVER_METADATA}"`
      )
    })

    it.each([
      [
        'has no API credentials',
        'token-no-session',
        'This connection has no Lily session. Sign in again.',
        [],
      ],
      [
        'has API credentials the API no longer renews',
        'token-session-ended',
        'The Lily session behind this connection ended. Sign in again.',
        ['refreshToken'],
      ],
    ])(
      'to a tool call whose user %s',
      async (_label, token, description, apiCalls) => {
        await expectChallenge(
          await app.post(token, callTool('list_plants'), session),
          401,
          'invalid_token',
          `Bearer error="invalid_token", error_description="${description}", resource_metadata="${SERVER_METADATA}"`
        )
        expect(app.apiCalls).toEqual(apiCalls)
      }
    )

    it.each(['/MCP', '/mcp/', '/%6dcp', '/mcp?x=1', '/mcp/anything'])(
      'to %s, every spelling the router serves as the endpoint',
      async (path) => {
        const response = await app.handler(
          new Request(`${SERVER_URL}${path}`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              accept: 'application/json, text/event-stream',
            },
            body: JSON.stringify(LIST_TOOLS),
          })
        )

        expect(response.status).toBe(401)
      }
    )

    it('to the GET probe with a token the server does not know', async () => {
      const probe = (token: string) =>
        app.handler(
          new Request(MCP_URL, {
            headers: { authorization: `Bearer ${token}` },
          })
        )

      expect((await probe('not-a-token')).status).toBe(401)
      expect((await probe('token-read')).status).toBe(200)
    })
  })

  describe('answers 403', () => {
    it('to a tool call the scopes do not cover, before it reads the arguments', async () => {
      const response = await app.post(
        'token-read',
        callTool('care_plant', { plantId: 'not-a-uuid', type: 'singing' }),
        session
      )

      await expectChallenge(
        response,
        403,
        'insufficient_scope',
        WRITE_CHALLENGE
      )
      expect(app.apiCalls).toEqual([])
    })

    it.each(['token-knowledge', 'token-knowledge-chatgpt'] as const)(
      'to a resource read the scopes do not cover (%s)',
      async (token) => {
        await expectChallenge(
          await app.post(token, readResource(PLANT_URI), session),
          403,
          'insufficient_scope',
          READ_CHALLENGE
        )
        expect(app.apiCalls).toEqual([])
      }
    )

    it.each([
      ['a line break', 'plant://x\r\nX-Evil: 1'],
      ['a line feed', 'plant://x\nX-Evil: 1'],
      ['a NUL', 'plant://x\u0000'],
      ['a character outside Latin-1', 'plant://x\u20ac'],
      ['a quote', 'plant://x", scope="plants:write'],
      ['a backslash', 'plant://x\\'],
    ])(
      'with the same challenge to a resource URI that holds %s',
      async (_label, uri) => {
        const response = await app.post(
          'token-knowledge',
          readResource(uri),
          session
        )

        expect(response.headers.get('x-evil')).toBeNull()
        await expectChallenge(
          response,
          403,
          'insufficient_scope',
          READ_CHALLENGE
        )
      }
    )

    it.each(SERVED_PLANT_SPELLINGS)(
      'to %s, a spelling the server reads as a plant, without plants:read',
      async (uri) => {
        await expectChallenge(
          await app.post('token-knowledge', readResource(uri), session),
          403,
          'insufficient_scope',
          READ_CHALLENGE
        )
        expect(app.apiCalls).toEqual([])
      }
    )

    it('to a tool call the token covers and its API session does not, asking for every scope of the token', async () => {
      const response = await app.post(
        'token-narrowed',
        callTool('care_plant', { plantId: PLANT_ID, type: 'watering' }),
        session
      )

      await expectChallenge(
        response,
        403,
        'insufficient_scope',
        `Bearer error="insufficient_scope", error_description="The care_plant tool needs the plants:write scope, which the Lily session of this connection does not carry.", scope="${SCOPES_SUPPORTED.join(' ')}", resource_metadata="${SERVER_METADATA}"`
      )
      expect(app.apiCalls).toEqual([])
    })

    it('to a whole batch when one of its calls is refused, and runs none', async () => {
      const batchSession = await app.openSession('token-all', '2025-03-26')

      const response = await app.post(
        'token-read',
        [
          callTool('list_plants', {}, 1),
          callTool('care_plant', { plantId: PLANT_ID, type: 'watering' }, 2),
        ],
        batchSession
      )

      await expectChallenge(
        response,
        403,
        'insufficient_scope',
        WRITE_CHALLENGE
      )
      expect(app.apiCalls).toEqual([])
    })
  })

  describe('answers a ChatGPT connection in the tool result', () => {
    it('with the 403 challenge in _meta and a sentence for the model', async () => {
      const response = await app.post(
        'token-read-chatgpt',
        callTool('care_plant', { plantId: 'not-a-uuid', type: 'singing' }),
        session
      )

      expect(response.status).toBe(200)
      expect(response.headers.get('www-authenticate')).toBeNull()
      expect((await response.json()).result).toEqual({
        isError: true,
        content: [
          { type: 'text', text: `${NEEDS_WRITE} Reconnect Lily to grant it.` },
        ],
        _meta: { 'mcp/www_authenticate': [WRITE_CHALLENGE] },
      })
      expect(app.apiCalls).toEqual([])
    })

    it('for the refused call of a batch, and runs the calls its scopes cover', async () => {
      const batchSession = await app.openSession('token-all', '2025-03-26')

      const response = await app.post(
        'token-read-chatgpt',
        [
          callTool('list_plants', {}, 1),
          callTool('care_plant', { plantId: PLANT_ID, type: 'watering' }, 2),
        ],
        batchSession
      )

      expect(response.status).toBe(200)
      const results = Object.fromEntries(
        (await response.json()).map(
          (message: { id: number; result: { _meta?: unknown } }) => [
            message.id,
            message.result._meta,
          ]
        )
      )
      expect(results[2]).toEqual({ 'mcp/www_authenticate': [WRITE_CHALLENGE] })
      expect(app.apiCalls).toEqual(['listPlants'])
    })

    it('and still runs the calls its scopes cover', async () => {
      const response = await app.post(
        'token-read-chatgpt',
        callTool('list_plants'),
        session
      )

      expect((await response.json()).result.isError).toBeUndefined()
      expect(app.apiCalls).toEqual(['listPlants'])
    })
  })

  describe('lets through', () => {
    it('initialize and a notification', async () => {
      const opened = await app.openSession('token-knowledge')
      const notified = await app.post(
        'token-knowledge',
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        opened
      )

      expect(opened['mcp-session-id']).not.toBe('')
      expect(notified.status).toBe(202)
    })

    it('tools/list for any scope, with the scope of every tool in securitySchemes', async () => {
      const response = await app.post('token-knowledge', LIST_TOOLS, session)

      expect(response.status).toBe(200)
      const { tools } = (await response.json()).result
      expect(
        Object.fromEntries(
          tools.map(
            (tool: { name: string; _meta: Record<string, unknown> }) => [
              tool.name,
              tool._meta.securitySchemes,
            ]
          )
        )
      ).toEqual({
        list_plants: [{ type: 'oauth2', scopes: ['plants:read'] }],
        get_plant_details: [{ type: 'oauth2', scopes: ['plants:read'] }],
        get_care_tasks: [{ type: 'oauth2', scopes: ['plants:read'] }],
        get_overdue_plants: [{ type: 'oauth2', scopes: ['plants:read'] }],
        care_plant: [{ type: 'oauth2', scopes: ['plants:write'] }],
        create_plant: [{ type: 'oauth2', scopes: ['plants:write'] }],
        ask_plant_question: [{ type: 'oauth2', scopes: ['knowledge:read'] }],
        list_rooms: [{ type: 'oauth2', scopes: ['plants:read'] }],
        get_care_history: [{ type: 'oauth2', scopes: ['plants:read'] }],
        search_plant_catalog: [{ type: 'oauth2', scopes: ['plants:read'] }],
        get_vacation: [{ type: 'oauth2', scopes: ['account:read'] }],
        get_account: [{ type: 'oauth2', scopes: ['account:read'] }],
        update_plant: [{ type: 'oauth2', scopes: ['plants:write'] }],
        create_room: [{ type: 'oauth2', scopes: ['plants:write'] }],
        set_vacation: [{ type: 'oauth2', scopes: ['account:write'] }],
        update_reminders: [{ type: 'oauth2', scopes: ['account:write'] }],
        mark_plant_dead: [{ type: 'oauth2', scopes: ['plants:delete'] }],
        undo_care_log: [{ type: 'oauth2', scopes: ['plants:delete'] }],
        delete_plant: [{ type: 'oauth2', scopes: ['plants:delete'] }],
        identify_plant: [{ type: 'oauth2', scopes: ['photos:write'] }],
      })
    })

    it('tools/list for a user without API credentials', async () => {
      const response = await app.post('token-no-session', LIST_TOOLS, session)

      expect(response.status).toBe(200)
    })

    it('a tool call and a resource read the scopes cover', async () => {
      const call = await app.post(
        'token-read',
        callTool('list_plants'),
        session
      )
      const read = await app.post(
        'token-read',
        readResource('care-schedule://today'),
        session
      )

      expect((await call.json()).result.isError).toBeUndefined()
      expect((await read.json()).result.contents).toHaveLength(1)
      expect(app.apiCalls).toEqual(['listPlants', 'getCareTasks'])
    })

    it('a batch whose calls the scopes all cover', async () => {
      const batchSession = await app.openSession('token-all', '2025-03-26')

      const response = await app.post(
        'token-read',
        [callTool('list_plants', {}, 1), { ...LIST_TOOLS, id: 2 }],
        batchSession
      )

      expect(response.status).toBe(200)
      expect(
        (await response.json()).map((message: { id: number }) => message.id)
      ).toEqual([1, 2])
    })

    it('a widget template for a connection without plants:read', async () => {
      const response = await app.post(
        'token-knowledge',
        readResource('ui://widget/plant-list'),
        session
      )

      expect(response.status).toBe(200)
    })

    it.each(SERVED_PLANT_SPELLINGS)(
      'a read of %s, a spelling the server reads as a plant, with plants:read',
      async (uri) => {
        const response = await app.post(
          'token-read',
          readResource(uri),
          session
        )

        const [content] = (await response.json()).result.contents
        expect(JSON.parse(content.text).id).toBe(PLANT_ID)
        expect(app.apiCalls).toEqual([`getPlant ${PLANT_ID}`])
      }
    )
  })

  it.each(UNSERVED_PLANT_SPELLINGS)(
    'serves nothing at %s, whatever the scopes',
    async (uri) => {
      for (const token of ['token-knowledge', 'token-all'] as const) {
        const response = await app.post(token, readResource(uri), session)
        const body = response.status === 403 ? {} : await response.json()

        expect(body.result).toBeUndefined()
      }
      expect(app.apiCalls).toEqual([])
    }
  )

  it('serves every resource and template of the registry, and no other', async () => {
    const list = async (method: string) =>
      (
        await (
          await app.post(
            'token-all',
            { jsonrpc: '2.0', id: 1, method },
            session
          )
        ).json()
      ).result

    const { resources } = await list('resources/list')
    const { resourceTemplates } = await list('resources/templates/list')

    expect(
      resources.map((resource: { uri: string }) => resource.uri).sort()
    ).toEqual(
      Object.values(FIXED_RESOURCES)
        .map(({ uri }) => uri)
        .sort()
    )
    expect(
      resourceTemplates.map(
        (template: { uriTemplate: string }) => template.uriTemplate
      )
    ).toEqual(
      Object.values(RESOURCE_TEMPLATES).map(({ uriTemplate }) => uriTemplate)
    )
  })

  it('answers a tool that hits a bug with a result, so the client keeps the tool', async () => {
    const response = await app.post(
      'token-all',
      callTool('care_plant', { plantId: PLANT_ID, type: 'watering' }),
      session
    )

    expect((await response.json()).result).toEqual({
      isError: true,
      content: [
        { type: 'text', text: 'Lily could not complete this request.' },
      ],
    })
  })

  it('reports an API that is down in the tool result, not as a sign-in challenge', async () => {
    const response = await app.post(
      'token-api-down',
      callTool('list_plants'),
      session
    )

    expect(response.status).toBe(200)
    expect((await response.json()).result).toEqual({
      isError: true,
      content: [
        {
          type: 'text',
          text: 'The Lily service could not complete this request. Try again later.',
        },
      ],
    })
  })
})

describe('the MCP endpoint, called from a browser', () => {
  const ORIGIN = 'https://claude.ai'
  let app: ReturnType<typeof startApp>

  beforeEach(() => {
    app = startApp(ORIGIN)
  })

  afterEach(() => app.dispose())

  it('lets the page read the challenge of a 401', async () => {
    const response = await app.post(null, LIST_TOOLS, { origin: ORIGIN })

    expect(response.status).toBe(401)
    expect(response.headers.get('access-control-allow-origin')).toBe(ORIGIN)
    expect(
      response.headers.get('access-control-expose-headers')?.split(',')
    ).toContain('WWW-Authenticate')
  })

  it('answers a preflight without a token', async () => {
    const response = await app.handler(
      new Request(MCP_URL, {
        method: 'OPTIONS',
        headers: {
          origin: ORIGIN,
          'access-control-request-method': 'POST',
          'access-control-request-headers': 'authorization',
        },
      })
    )

    expect(response.status).toBe(204)
    expect(response.headers.get('www-authenticate')).toBeNull()
    expect(response.headers.get('access-control-allow-origin')).toBe(ORIGIN)
  })
})
