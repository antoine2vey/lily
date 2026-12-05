import { type ChildProcess, spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { Array, Record } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer()
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      probe.close(() =>
        typeof address === 'object' && address !== null
          ? resolve(address.port)
          : reject(new Error('no port'))
      )
    })
  })

let server: ChildProcess | undefined
let baseUrl = ''

beforeAll(async () => {
  const port = await freePort()
  baseUrl = `http://127.0.0.1:${port}`
  server = spawn(
    'bun',
    [fileURLToPath(new URL('../index.ts', import.meta.url))],
    {
      env: {
        ...process.env,
        MCP_PORT: `${port}`,
        MCP_SERVER_URL: baseUrl,
        API_BASE_URL: 'http://127.0.0.1:9',
        SERVICE_TOKEN_SECRET: 'openapi-server-test',
        DATABASE_URL: 'postgres://nobody:nobody@127.0.0.1:9/none',
      },
      stdio: 'ignore',
    }
  )
  for (let attempt = 0; attempt < 100; attempt++) {
    const up = await fetch(`${baseUrl}/health`).then(
      (response) => response.ok,
      () => false
    )
    if (up) return
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error('MCP server did not start')
}, 15_000)

afterAll(() => {
  server?.kill()
})

interface Operation {
  readonly security?: ReadonlyArray<Record<string, ReadonlyArray<string>>>
}

const documentedOperations = async () => {
  const document = await fetch(`${baseUrl}/openapi.json`).then((response) =>
    response.json()
  )
  const paths: Record<string, Record<string, Operation>> = document.paths
  return Array.flatMap(Record.toEntries(paths), ([path, item]) =>
    Array.map(Record.toEntries(item), ([method, operation]) => ({
      path,
      method: method.toUpperCase(),
      needsBearer: (operation.security ?? []).length > 0,
    }))
  )
}

describe('the OpenAPI document on the running server', () => {
  it('is served to an anonymous client', async () => {
    const response = await fetch(`${baseUrl}/openapi.json`)

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toMatch(/^application\/json\b/)
    expect((await response.json()).openapi).toMatch(/^3\.1\./)
  })

  it('leaves the MCP endpoint behind the bearer challenge', async () => {
    const response = await fetch(`${baseUrl}/mcp`)

    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource"`
    )
  })

  it('answers an undocumented path with 404', async () => {
    const response = await fetch(`${baseUrl}/openapi.yaml`)

    expect(response.status).toBe(404)
  })

  it('routes every documented operation', async () => {
    const operations = await documentedOperations()
    expect(operations.length).toBeGreaterThan(0)

    for (const { path, method, needsBearer } of operations) {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        redirect: 'manual',
        headers: needsBearer ? { authorization: 'Bearer routing-probe' } : {},
      })
      expect([404, 405], `${method} ${path}`).not.toContain(response.status)
    }
  })
})
