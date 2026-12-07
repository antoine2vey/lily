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
      ['a single label', 'example'],
      ['a punycode label', 'xn--bcher-kva.example'],
      ['a hyphen inside a label', 'my-files.example'],
      ['a 63-character label', `${'a'.repeat(63)}.example`],
      ['the highest port', 'files.example:65535'],
    ])('reads %s', async (_, entry) => {
      expect(await allowlist({ MCP_FILE_HOST_ALLOWLIST: entry })).toEqual(
        Exit.succeed([entry])
      )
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
      ['a leading dot', '.example'],
      ['an empty label', 'a..b'],
      ['a trailing dot', 'files.example.'],
      ['a lone hyphen', '-'],
      ['a label that starts with a hyphen', '-files.example'],
      ['a label that ends with a hyphen', 'files-.example'],
      ['a 64-character label', `${'a'.repeat(64)}.example`],
      ['port 0', 'files.example:0'],
      ['a port past 65535', 'files.example:65536'],
      ['a port with a leading zero', 'files.example:08443'],
      ['an empty port', 'files.example:'],
    ])('refuses %s, naming the entry', async (_, entry) => {
      const error = failureOf(
        await allowlist({ MCP_FILE_HOST_ALLOWLIST: `files.example,${entry}` })
      )

      expect(error).toBeInstanceOf(Config.ConfigError)
      expect(`${error}`).toContain(
        `MCP_FILE_HOST_ALLOWLIST entry "${entry}" can never match a download URL.`
      )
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
