import { runInNewContext } from 'node:vm'
import { careFeedbackTemplate } from '@lily/mcp/widgets/templates/care-feedback'
import { careTasksTemplate } from '@lily/mcp/widgets/templates/care-tasks'
import { plantDetailsTemplate } from '@lily/mcp/widgets/templates/plant-details'
import { plantListTemplate } from '@lily/mcp/widgets/templates/plant-list'
import { describe, expect, it } from 'vitest'

type Message = {
  readonly jsonrpc: string
  readonly id?: number | undefined
  readonly method?: string
  readonly params?: Record<string, unknown>
  readonly result?: unknown
}

const PLANTS = {
  plants: [
    { id: 'p1', name: 'Bonsai', healthColor: 'green', healthLabel: 'Healthy' },
  ],
}

/**
 * Runs a widget's script in a window whose parent is a host that answers as
 * the MCP Apps spec says: nothing before `ui/notifications/initialized`.
 */
const mountInHost = (
  template: string,
  options: { readonly openai?: Record<string, unknown> } = {}
) => {
  const sent: Array<Message> = []
  const listeners: Array<(event: { source: unknown; data: unknown }) => void> =
    []
  const classes = new Set<string>()
  const root: {
    innerHTML: string
    addEventListener: (type: string, listener: (event: unknown) => void) => void
    click: (event: unknown) => void
  } = {
    innerHTML: '',
    addEventListener: (_: string, listener: (event: unknown) => void) => {
      root.click = listener
    },
    click: () => undefined,
  }
  const parent = { postMessage: (message: Message) => sent.push(message) }
  const window = {
    parent,
    ...(options.openai === undefined ? {} : { openai: options.openai }),
    addEventListener: (type: string, listener: (typeof listeners)[0]) => {
      if (type === 'message') listeners.push(listener)
    },
    matchMedia: () => ({ matches: false }),
  }
  const scripts = [...template.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  runInNewContext(scripts.map(([, source]) => source).join('\n'), {
    window,
    document: {
      getElementById: () => root,
      documentElement: {
        classList: {
          toggle: (name: string, on: boolean) =>
            on ? classes.add(name) : classes.delete(name),
          contains: (name: string) => classes.has(name),
        },
      },
    },
    setTimeout: () => 0,
    setInterval: () => 0,
    clearInterval: () => undefined,
    navigator: {},
  })
  const fromHost = (data: Message) => {
    for (const listener of listeners) listener({ source: parent, data })
  }
  return { sent, root, classes, fromHost }
}

const initialize = (host: ReturnType<typeof mountInHost>, theme = 'light') => {
  const request = host.sent.find(({ method }) => method === 'ui/initialize')
  host.fromHost({
    jsonrpc: '2.0',
    id: request?.id,
    result: {
      protocolVersion: '2026-01-26',
      hostCapabilities: {},
      hostInfo: { name: 'host', version: '1' },
      hostContext: { theme },
    },
  })
}

const toolResult = (structuredContent: unknown): Message => ({
  jsonrpc: '2.0',
  method: 'ui/notifications/tool-result',
  params: { content: [], structuredContent },
})

describe.each([
  ['plant list', plantListTemplate],
  ['plant details', plantDetailsTemplate],
  ['care tasks', careTasksTemplate],
  ['care feedback', careFeedbackTemplate],
])('the %s widget in an MCP Apps host', (_, template) => {
  it('opens with ui/initialize as the spec shapes it', () => {
    const host = mountInHost(template)

    expect(host.sent).toEqual([
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'ui/initialize',
        params: {
          appInfo: { name: 'lily-widget', version: '1.0.0' },
          appCapabilities: {},
          protocolVersion: '2026-01-26',
        },
      },
    ])
  })

  it('confirms the handshake and renders the tool result that follows', () => {
    const host = mountInHost(template)
    initialize(host)

    expect(host.sent.at(-1)).toEqual({
      jsonrpc: '2.0',
      method: 'ui/notifications/initialized',
    })
    expect(host.root.innerHTML).toBe('')
    host.fromHost(toolResult(PLANTS))
    expect(host.root.innerHTML).not.toBe('')
  })

  it.each(['dark', 'light'])('takes the %s theme of the host', (theme) => {
    const host = mountInHost(template)
    initialize(host, theme)

    expect(host.classes.has('dark')).toBe(theme === 'dark')
    expect(host.classes.has('light')).toBe(theme === 'light')
  })

  it.each(['ui/resource-teardown', 'ping'])(
    'answers the host request %s',
    (method) => {
      const host = mountInHost(template)
      initialize(host)
      host.fromHost({ jsonrpc: '2.0', id: 7, method, params: {} })

      expect(host.sent.at(-1)).toEqual({ jsonrpc: '2.0', id: 7, result: {} })
    }
  )
})

describe('the plant list widget', () => {
  it('renders the plants of the tool result', () => {
    const host = mountInHost(plantListTemplate)
    initialize(host)
    host.fromHost(toolResult(PLANTS))

    expect(host.root.innerHTML).toContain('Bonsai')
  })

  const clickDetails = (host: ReturnType<typeof mountInHost>) =>
    host.root.click({
      target: {
        closest: () => ({
          dataset: { action: 'details', plantName: 'Bonsai' },
        }),
      },
    })

  it('asks for the details with ui/message in a host without window.openai', () => {
    const host = mountInHost(plantListTemplate)
    initialize(host)
    host.fromHost(toolResult(PLANTS))
    clickDetails(host)

    expect(host.sent.at(-1)).toEqual({
      jsonrpc: '2.0',
      id: 2,
      method: 'ui/message',
      params: {
        role: 'user',
        content: [{ type: 'text', text: 'Show me the details for Bonsai' }],
      },
    })
  })

  it('asks for the details with sendFollowUpMessage where ChatGPT offers it', () => {
    const prompts: Array<unknown> = []
    const host = mountInHost(plantListTemplate, {
      openai: {
        toolOutput: PLANTS,
        sendFollowUpMessage: (prompt: unknown) => prompts.push(prompt),
      },
    })
    clickDetails(host)

    expect(host.root.innerHTML).toContain('Bonsai')
    expect(prompts).toEqual([{ prompt: 'Show me the details for Bonsai' }])
    expect(host.sent.map(({ method }) => method)).toEqual(['ui/initialize'])
  })
})
