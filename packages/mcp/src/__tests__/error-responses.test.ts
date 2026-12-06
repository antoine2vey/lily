import { SERVER_URL, startApp } from '@lily/mcp/__tests__/app'
import { afterAll, describe, expect, it } from 'vitest'

const baseUrl = SERVER_URL
const app = startApp()

afterAll(() => app.dispose())

const send = (
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body: string | null = null
) => app.handler(new Request(`${baseUrl}${path}`, { method, headers, body }))

const expectProblem = async (
  response: Response,
  status: number,
  title: string,
  code: string
) => {
  expect(response.status).toBe(status)
  expect(response.headers.get('content-type')).toBe('application/problem+json')
  const body = await response.json()
  expect(body).toEqual({
    type: 'about:blank',
    title,
    status,
    detail: expect.stringMatching(/\S/),
    code,
    hint: expect.stringMatching(/\S/),
  })
  return body
}

const MCP_REQUEST = {
  authorization: 'Bearer token-all',
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
}

describe('error responses of the MCP host', () => {
  it.each([
    ['GET', '/orank-probe-test'],
    ['GET', '/'],
    ['POST', '/'],
    ['GET', '/sse'],
    ['DELETE', '/openapi.json'],
  ])(
    'answers %s %s with a 404 problem that points at the OpenAPI document',
    async (method, path) => {
      const body = await expectProblem(
        await send(method, path),
        404,
        'Not Found',
        'not_found'
      )
      expect(body.hint).toContain(`${baseUrl}/openapi.json`)
    }
  )

  it.each([
    ['POST', '/mcp'],
    ['GET', '/mcp/apps'],
  ])(
    'answers an anonymous %s %s with a 401 problem and the bearer challenge',
    async (method, path) => {
      const response = await send(method, path)

      expect(response.headers.get('www-authenticate')).toBe(
        `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource"`
      )
      const body = await expectProblem(
        response,
        401,
        'Unauthorized',
        'unauthorized'
      )
      expect(body.hint).toContain(
        `${baseUrl}/.well-known/oauth-protected-resource`
      )
    }
  )

  it('answers a route of the MCP path that does not exist with a 404 problem once a bearer is sent', async () => {
    await expectProblem(
      await send('GET', '/mcp/apps', { authorization: 'Bearer token-all' }),
      404,
      'Not Found',
      'not_found'
    )
  })

  it('gives the transport errors of /mcp a problem body and keeps their headers', async () => {
    const put = await send('PUT', '/mcp', MCP_REQUEST)
    expect(put.headers.get('allow')).toBe('POST')
    await expectProblem(put, 405, 'Method Not Allowed', 'method_not_allowed')

    await expectProblem(
      await send(
        'POST',
        '/mcp',
        { ...MCP_REQUEST, 'content-type': 'text/plain' },
        '{}'
      ),
      415,
      'Unsupported Media Type',
      'unsupported_media_type'
    )
    await expectProblem(
      await send('POST', '/mcp', { ...MCP_REQUEST, accept: 'text/html' }, '{}'),
      406,
      'Not Acceptable',
      'not_acceptable'
    )
    await expectProblem(
      await send(
        'POST',
        '/mcp',
        { ...MCP_REQUEST, origin: 'https://not-allowed.example' },
        '{}'
      ),
      403,
      'Forbidden',
      'forbidden'
    )
  })

  it('answers an unknown MCP session with a 404 problem that asks for a new session', async () => {
    const body = await expectProblem(
      await send(
        'POST',
        '/mcp',
        { ...MCP_REQUEST, 'mcp-session-id': 'no-such-session' },
        JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
      ),
      404,
      'Not Found',
      'session_not_found'
    )
    expect(body.hint).toContain('initialize')
  })

  it('leaves a JSON-RPC error of the transport as it is', async () => {
    const response = await send(
      'POST',
      '/mcp',
      MCP_REQUEST,
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    )

    expect(response.status).toBe(400)
    expect(response.headers.get('content-type')).toMatch(/^application\/json\b/)
    expect(await response.json()).toMatchObject({
      jsonrpc: '2.0',
      error: { code: expect.any(Number) },
    })
  })
})
