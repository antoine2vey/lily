import {
  McpAllowedOrigins,
  McpFileAllowPrivateAddresses,
  McpFileHostAllowlist,
  McpPort,
  McpServerUrl,
} from '@lily/mcp/config'
import { failureOf } from '@lily/shared/testing'
import { Config, ConfigProvider, Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

const runWith = (env: Record<string, string>) =>
  Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env)))

describe('MCP config', () => {
  describe('McpPort', () => {
    it('should default to 3001 when not set', async () => {
      const result = await McpPort.pipe(runWith({}), Effect.runPromise)
      expect(result).toBe(3001)
    })

    it('should use env value when set', async () => {
      const result = await McpPort.pipe(
        runWith({ MCP_PORT: '4000' }),
        Effect.runPromise
      )
      expect(result).toBe(4000)
    })
  })

  describe('McpServerUrl', () => {
    it('should default to http://localhost:3001 when not set', async () => {
      const result = await McpServerUrl.pipe(runWith({}), Effect.runPromise)
      expect(result).toBe('http://localhost:3001')
    })

    it('should use env value when set', async () => {
      const result = await McpServerUrl.pipe(
        runWith({ MCP_SERVER_URL: 'https://mcp.example.com' }),
        Effect.runPromise
      )
      expect(result).toBe('https://mcp.example.com')
    })

    it('should strip trailing slash', async () => {
      const result = await McpServerUrl.pipe(
        runWith({ MCP_SERVER_URL: 'https://mcp.example.com/' }),
        Effect.runPromise
      )
      expect(result).toBe('https://mcp.example.com')
    })
  })

  describe('McpAllowedOrigins', () => {
    it('should default to empty array when not set', async () => {
      const result = await McpAllowedOrigins.pipe(
        runWith({}),
        Effect.runPromise
      )
      expect(result).toEqual([])
    })

    it('should parse comma-separated origins', async () => {
      const result = await McpAllowedOrigins.pipe(
        runWith({
          MCP_ALLOWED_ORIGINS: 'http://localhost:3000, http://example.com',
        }),
        Effect.runPromise
      )
      expect(result).toEqual(['http://localhost:3000', 'http://example.com'])
    })
  })

  describe('McpFileHostAllowlist', () => {
    const allowlist = (env: Record<string, string>) =>
      McpFileHostAllowlist.pipe(runWith(env), Effect.runPromiseExit)

    it('is empty when not set or set to nothing', async () => {
      expect(await allowlist({})).toEqual(Exit.succeed([]))
      expect(await allowlist({ MCP_FILE_HOST_ALLOWLIST: '' })).toEqual(
        Exit.succeed([])
      )
    })

    it('reads comma-separated hosts, with a port other than 443', async () => {
      expect(
        await allowlist({
          MCP_FILE_HOST_ALLOWLIST:
            ' files.oaiusercontent.com, localhost:8443 ,,',
        })
      ).toEqual(Exit.succeed(['files.oaiusercontent.com', 'localhost:8443']))
    })

    it.each([
      ['an IPv4 address', '127.0.0.1'],
      ['an IPv6 address', '[::1]'],
      ['an IPv4 address with a port', '10.0.0.1:8443'],
      ['a number that a URL reads as an address', '2130706433'],
      ['upper case', 'Files.Example'],
      ['the default port', 'files.example:443'],
      ['a scheme', 'https://files.example'],
      ['a path', 'files.example/photos'],
      ['credentials', 'user@files.example'],
      ['a wildcard', '*.files.example'],
    ])('refuses %s', async (_, entry) => {
      expect(
        failureOf(await allowlist({ MCP_FILE_HOST_ALLOWLIST: entry }))
      ).toBeInstanceOf(Config.ConfigError)
    })
  })

  describe('McpFileAllowPrivateAddresses', () => {
    it('is off when not set', async () => {
      expect(
        await McpFileAllowPrivateAddresses.pipe(runWith({}), Effect.runPromise)
      ).toBe(false)
    })
  })
})
