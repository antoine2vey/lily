import { runMcpServer } from '@lily/mcp/__tests__/server'
import { describe, expect, it } from 'vitest'

describe('MCP server startup', () => {
  it('stops before serving when MCP_SERVER_URL is not an origin', async () => {
    const { code, output } = await runMcpServer({
      MCP_SERVER_URL: 'https://mcp.example/mcp',
    })

    expect(code).not.toBeNull()
    expect(code).not.toBe(0)
    expect(output).toContain('MCP_SERVER_URL')
  }, 15_000)
})
