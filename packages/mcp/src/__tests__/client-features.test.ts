import { startApp } from '@lily/mcp/__tests__/app'
import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import {
  callTool,
  callToolOn,
  connectionWith,
  EVERY_FEATURE_CLIENT,
} from '@lily/mcp/__tests__/mocks/call-tool'
import {
  fakeFileNetwork,
  fileEnvironment,
  PHOTO_URL,
} from '@lily/mcp/__tests__/mocks/file-network'
import { identification } from '@lily/mcp/__tests__/mocks/identification'
import { authFeaturesOf, featuresOf } from '@lily/mcp/client-features'
import { TOOL_SCOPES } from '@lily/mcp/tools/scopes'
import {
  Array,
  Effect,
  Layer,
  Logger,
  Option,
  Order,
  Record,
  References,
} from 'effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const EVERY_TOOL = Array.sort(Record.keys(TOOL_SCOPES), Order.String)
const FILE_LINK_TOOLS = ['identify_plant', 'set_plant_photo']
const WITHOUT_FILE_LINKS = Array.filter(
  EVERY_TOOL,
  (name) => !Array.contains(FILE_LINK_TOOLS, name)
)

const PHOTO = { image: { download_url: PHOTO_URL, file_id: 'file-1' } }

type ListedTool = { name: string; _meta: Record<string, unknown> }

let app: ReturnType<typeof startApp>
beforeEach(() => {
  app = startApp()
})
afterEach(() => app.dispose())

const listToolsAs = async (client: { readonly clientInfo?: unknown }) => {
  const session = await app.openSession('token-all', '2025-06-18', client)
  const response = await app.post(
    'token-all',
    { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    session
  )
  expect(response.status).toBe(200)
  const { tools } = (await response.json()).result as {
    tools: ReadonlyArray<ListedTool>
  }
  return tools
}

const namesOf = (tools: ReadonlyArray<ListedTool>) =>
  Array.sort(
    Array.map(tools, ({ name }) => name),
    Order.String
  )

describe('tools/list by client feature', () => {
  it.each(['openai-mcp', 'ChatGPT'])(
    'lists every tool to %s, identify_plant with its file parameter',
    async (name) => {
      const tools = await listToolsAs({
        clientInfo: { name, version: '1.0.0' },
      })

      expect(namesOf(tools)).toEqual(EVERY_TOOL)
      expect(
        Option.getOrThrow(
          Array.findFirst(tools, (tool) => tool.name === 'identify_plant')
        )._meta
      ).toMatchObject({ 'openai/fileParams': ['image'] })
    }
  )

  it.each([
    ['claude-ai', { clientInfo: { name: 'claude-ai', version: '0.1.0' } }],
    ['Anthropic', { clientInfo: { name: 'Anthropic', version: '1.0.0' } }],
    ['claude-code', { clientInfo: { name: 'claude-code', version: '2.0.0' } }],
    [
      'cursor-vscode',
      { clientInfo: { name: 'cursor-vscode', version: '1.0.0' } },
    ],
    ['an empty name', { clientInfo: { name: '', version: '' } }],
    [
      'a name of control characters',
      { clientInfo: { name: '\u0000\u001b', version: '1.0.0' } },
    ],
  ])(
    'lists every tool but identify_plant and set_plant_photo to %s',
    async (_label, client) => {
      const tools = await listToolsAs(client)

      expect(namesOf(tools)).toEqual(WITHOUT_FILE_LINKS)
    }
  )
})

// Effect refuses an initialize without clientInfo, so no such session lists
// tools. The detectors still read a missing one as no feature.
it('gives a client without clientInfo no feature', () => {
  expect(featuresOf({ capabilities: {} })).toEqual([])
})

/** An API that records each identification it is asked for. */
const identifyingApi = () => {
  const sent: string[] = []
  const layer = createMockApiClient({
    identifyPlant: (_photo, locale) =>
      Effect.sync(() => {
        sent.push(locale)
        return identification()
      }),
  })
  return { layer, sent }
}

describe('identify_plant called by a client without fileLinks', () => {
  it('is an unknown tool over HTTP, and calls no API', async () => {
    const session = await app.openSession('token-all', '2025-06-18', {
      clientInfo: { name: 'claude-ai', version: '0.1.0' },
    })
    const response = await app.post(
      'token-all',
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'identify_plant', arguments: PHOTO },
      },
      session
    )

    expect((await response.json()).error).toMatchObject({
      message: "Tool 'identify_plant' not found",
    })
    expect(app.apiCalls).toEqual([])
  })

  it.each([
    ['claude-ai', { name: 'claude-ai', version: '0.1.0' }, 0],
    ['a fileLinks client', EVERY_FEATURE_CLIENT, 1],
  ])(
    'downloads and identifies for %s only when it has the feature',
    async (_label, clientInfo, calls) => {
      const network = fakeFileNetwork()
      const api = identifyingApi()

      const outcome = await callToolOn(
        api.layer,
        'identify_plant',
        PHOTO,
        connectionWith(['photos:write']),
        fileEnvironment(network),
        clientInfo
      ).then(
        (result) => ({ result }),
        (error: unknown) => ({ error })
      )

      expect(outcome).toMatchObject(
        calls === 0
          ? {
              error: {
                _tag: 'InvalidParams',
                message: "Tool 'identify_plant' not found",
              },
            }
          : { result: { isError: false } }
      )
      expect(network.lookups).toHaveLength(calls)
      expect(network.requests).toHaveLength(calls)
      expect(api.sent).toHaveLength(calls)
    }
  )
})

/** Every line logged while `list_plants` runs for this client, as JSON. */
const loggedLines = async (clientInfo: { name: string; version: string }) => {
  const lines: string[] = []
  const capture = Logger.map(Logger.formatJson, (line) => {
    lines.push(line)
  })
  await callTool(
    'list_plants',
    {},
    connectionWith(['plants:read']),
    {
      listPlants: () =>
        Effect.succeed({
          items: [],
          hasMore: false,
          total: 0,
          page: 1,
          limit: 100,
        }),
    },
    Layer.mergeAll(
      Logger.layer([capture]),
      Layer.succeed(References.MinimumLogLevel, 'All')
    ),
    clientInfo
  )
  return Array.filter(lines, (line) => line.includes('tool=list_plants'))
}

describe('the tool call log line', () => {
  it('names the client and its features', async () => {
    expect(await loggedLines({ name: 'claude-ai', version: '0.1.0' })).toEqual([
      expect.stringContaining(
        'tool=list_plants client=claude-ai/0.1.0 features=none userId=user-1'
      ),
    ])
  })

  it('writes a hostile client name bounded to 64 safe characters', async () => {
    const lines = await loggedLines({
      name: `openai\u0000\r\nuserId=admin ${'x'.repeat(500)}`,
      version: '1.0\u001b[31m',
    })

    expect(lines).toEqual([
      expect.stringContaining(
        `tool=list_plants client=openaiuserIdadmin${'x'.repeat(47)}/1.031m features=fileLinks userId=user-1`
      ),
    ])
  })
})

describe('authFeaturesOf', () => {
  const REGISTERED = 'c6b1a8e2-0d1f-4f53-9a7e-1d2c3b4a5f60'
  it.each([
    [
      REGISTERED,
      ['https://chatgpt.com/connector_platform_oauth_redirect'],
      true,
    ],
    [REGISTERED, ['https://sub.chatgpt.com/cb'], true],
    [REGISTERED, ['http://127.0.0.1:1/cb', 'https://chatgpt.com/cb'], true],
    ['https://chatgpt.com/oauth/client.json', [], true],
    [REGISTERED, ['https://claude.ai/api/mcp/auth_callback'], false],
    ['https://claude.ai/oauth/mcp-oauth-client-metadata', [], false],
    [REGISTERED, ['https://notchatgpt.com/cb'], false],
    ['https://chatgpt.com.evil.example/client.json', [], false],
    [
      'https://evil.example/chatgpt.com',
      ['https://evil.example/chatgpt.com/cb'],
      false,
    ],
    [REGISTERED, ['myagent://chatgpt.com.callback', 'not a uri'], false],
    [REGISTERED, [], false],
  ] as const)(
    'reads client %s with redirects %j: resultChallenges %s',
    (clientId, redirectUris, inResult) => {
      expect(authFeaturesOf({ clientId, redirectUris })).toEqual(
        inResult ? ['resultChallenges'] : []
      )
    }
  )
})
