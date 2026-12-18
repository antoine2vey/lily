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

const SERVER_ENTRY = fileURLToPath(new URL('../index.ts', import.meta.url))

const serverEnv = (port: number, env: Record<string, string>) => ({
  ...process.env,
  MCP_PORT: `${port}`,
  MCP_SERVER_URL: `http://127.0.0.1:${port}`,
  API_BASE_URL: UNREACHABLE_API_URL,
  SERVICE_TOKEN_SECRET: 'mcp-server-test',
  DATABASE_URL: UNREACHABLE_DATABASE_URL,
  ...env,
})

export const startMcpServer = async () => {
  const port = await freePort()
  const baseUrl = `http://127.0.0.1:${port}`
  const server = spawn('bun', [SERVER_ENTRY], {
    env: serverEnv(port, {}),
    stdio: 'ignore',
  })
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

/**
 * Runs the server with `env` until it exits or 10 seconds pass, and returns
 * its exit code, `null` when it was still running, and what it printed.
 */
export const runMcpServer = async (env: Record<string, string>) => {
  const server = Bun.spawn(['bun', SERVER_ENTRY], {
    env: serverEnv(await freePort(), env),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const deadline = setTimeout(() => server.kill(), 10_000)
  const code = await server.exited
  clearTimeout(deadline)
  const output = await Promise.all([
    new Response(server.stdout).text(),
    new Response(server.stderr).text(),
  ])
  return {
    code: server.signalCode === null ? code : null,
    output: output.join(''),
  }
}
