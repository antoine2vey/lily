import { MCP_URL, SERVER_URL, startApp } from '@lily/mcp/__tests__/app'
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
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const METADATA = 'https://mcp.test/.well-known/oauth-protected-resource'
const PLANT_ID = '3f2b8c1e-5d4a-4b7e-9c0d-1a2b3c4d5e6f'
const PLANT_URI = `plant://${PLANT_ID}`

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

const SERVER_METADATA = `${SERVER_URL}/.well-known/oauth-protected-resource`
const NEEDS_WRITE =
  'The care_plant tool needs the plants:write scope, which this connection was not granted.'
const WRITE_CHALLENGE = `Bearer error="insufficient_scope", error_description="${NEEDS_WRITE}", scope="plants:read plants:write", resource_metadata="${SERVER_METADATA}"`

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
        const uri = PLANT_URI
        await expectChallenge(
          await app.post(token, readResource(uri), session),
          403,
          'insufficient_scope',
          `Bearer error="insufficient_scope", error_description="The resource ${uri} needs the plants:read scope, which this connection was not granted.", scope="plants:read knowledge:read", resource_metadata="${SERVER_METADATA}"`
        )
        expect(app.apiCalls).toEqual([])
      }
    )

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

    it('a call whose user lost the race to renew the API credentials', async () => {
      const response = await app.post(
        'token-refresh-raced',
        callTool('list_plants'),
        session
      )

      expect((await response.json()).result.isError).toBeUndefined()
      expect(app.apiCalls).toEqual(['refreshToken', 'listPlants'])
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
