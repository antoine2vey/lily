import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'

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

const UNREACHABLE_API_URL = 'http://127.0.0.1:9'
const UNREACHABLE_DATABASE_URL = 'postgres://nobody:nobody@127.0.0.1:9/none'

export const startMcpServer = async () => {
  const port = await freePort()
  const baseUrl = `http://127.0.0.1:${port}`
  const server = spawn(
    'bun',
    [fileURLToPath(new URL('../index.ts', import.meta.url))],
    {
      env: {
        ...process.env,
        MCP_PORT: `${port}`,
        MCP_SERVER_URL: baseUrl,
        API_BASE_URL: UNREACHABLE_API_URL,
        SERVICE_TOKEN_SECRET: 'mcp-server-test',
        DATABASE_URL: UNREACHABLE_DATABASE_URL,
      },
      stdio: 'ignore',
    }
  )
  for (let attempt = 0; attempt < 100; attempt++) {
    const up = await fetch(`${baseUrl}/health`).then(
      (response) => response.ok,
      () => false
    )
    if (up) return { baseUrl, stop: () => server.kill() }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  server.kill()
  throw new Error('MCP server did not start')
}
