import {
  McpAllowedOrigins,
  McpFileAllowPrivateAddresses,
  McpFileHostAllowlist,
  McpServerUrl,
} from '@lily/mcp/config'
import { failureOf } from '@lily/shared/testing'
import { Config, ConfigProvider, Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

const runWith = (env: Record<string, string>) =>
  Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env)))

describe('MCP config', () => {
  describe('McpServerUrl', () => {
    const serverUrl = (env: Record<string, string>) =>
      McpServerUrl.pipe(runWith(env), Effect.runPromiseExit)

    it('is the local server when not set', async () => {
      expect(await serverUrl({})).toEqual(Exit.succeed('http://localhost:3001'))
    })

    it.each([
      ['a trailing slash', 'https://mcp.example/', 'https://mcp.example'],
      ['a non-ASCII host', 'https://mcp.éxample', 'https://mcp.xn--xample-9ua'],
      ['the default port', 'https://mcp.example:443', 'https://mcp.example'],
      ['a port', 'http://127.0.0.1:3001', 'http://127.0.0.1:3001'],
    ])('loads a URL with %s as its origin', async (_, value, origin) => {
      expect(await serverUrl({ MCP_SERVER_URL: value })).toEqual(
        Exit.succeed(origin)
      )
    })

    it.each([
      ['a quote', 'https://mcp.example/"'],
      ['a path', 'https://mcp.example/mcp'],
      ['a query', 'https://mcp.example?x=1'],
      ['a fragment', 'https://mcp.example#top'],
      ['credentials', 'https://u:p@mcp.example'],
      ['another protocol', 'ftp://mcp.example'],
      ['no protocol', 'mcp.example'],
    ])('refuses a value with %s, naming MCP_SERVER_URL', async (_, value) => {
      const error = failureOf(await serverUrl({ MCP_SERVER_URL: value }))

      expect(error).toBeInstanceOf(Config.ConfigError)
      expect(`${error}`).toContain('MCP_SERVER_URL')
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

    const NOT_A_HOST =
      'is not lower-case letters, digits, hyphens and dots with an optional :port'
    const AN_IP = 'is an IP address, and Lily downloads only from a DNS name'
    const EMPTY_LABEL =
      'has an empty label, from a leading, trailing or doubled dot'
    const writtenAs = (host: string) =>
      `can never match a download URL, which writes this host as "${host}"`

    it.each([
      ['an IPv4 address', '127.0.0.1', AN_IP],
      ['an IPv6 address', '[::1]', NOT_A_HOST],
      ['an IPv4 address with a port', '10.0.0.1:8443', AN_IP],
      [
        'a number that a URL reads as an address',
        '2130706433',
        writtenAs('127.0.0.1'),
      ],
      [
        'a last label that a URL reads as a number',
        'files.123',
        'is not a host a URL can have',
      ],
      ['upper case', 'Files.Example', NOT_A_HOST],
      [
        'an underscore, which a URL host can have',
        'files_host.example',
        NOT_A_HOST,
      ],
      ['the default port', 'files.example:443', writtenAs('files.example')],
      ['a scheme', 'https://files.example', NOT_A_HOST],
      ['a path', 'files.example/photos', NOT_A_HOST],
      ['credentials', 'user@files.example', NOT_A_HOST],
      ['a wildcard', '*.files.example', NOT_A_HOST],
      ['a leading dot', '.example', EMPTY_LABEL],
      ['an empty label', 'a..b', EMPTY_LABEL],
      ['a trailing dot', 'files.example.', EMPTY_LABEL],
      [
        'a lone hyphen',
        '-',
        'has the label "-", which starts or ends with a hyphen',
      ],
      [
        'a label that starts with a hyphen',
        '-files.example',
        'has the label "-files", which starts or ends with a hyphen',
      ],
      [
        'a label that ends with a hyphen',
        'files-.example',
        'has the label "files-", which starts or ends with a hyphen',
      ],
      [
        'a 64-character label',
        `${'a'.repeat(64)}.example`,
        'has a label of 64 characters, over the 63 a DNS label can have',
      ],
      [
        'port 0',
        'files.example:0',
        'has port 0, and a download uses a port from 1 to 65535',
      ],
      [
        'a port past 65535',
        'files.example:65536',
        'has port 65536, and a download uses a port from 1 to 65535',
      ],
      [
        'a port with a leading zero',
        'files.example:08443',
        writtenAs('files.example:8443'),
      ],
      ['an empty port', 'files.example:', NOT_A_HOST],
    ])(
      'refuses %s, naming the entry and what is wrong',
      async (_, entry, why) => {
        const error = failureOf(
          await allowlist({ MCP_FILE_HOST_ALLOWLIST: `files.example,${entry}` })
        )

        expect(error).toBeInstanceOf(Config.ConfigError)
        expect(`${error}`).toContain(
          `MCP_FILE_HOST_ALLOWLIST entry "${entry}" ${why}. Write a lower-case DNS name such as files.example, with a port from 1 to 65535 only when it is not 443, and no IP address, wildcard, scheme or path.`
        )
      }
    )

    it.each([
      ['an underscore', 'files_host.example'],
      ['a trailing dot', 'files.example.'],
      ['a hyphen-edged label', '-files.example'],
      ['a 64-character label', `${'a'.repeat(64)}.example`],
      ['an IP address', '127.0.0.1'],
    ])(
      'never says an entry with %s, which a URL host can equal, can never match',
      async (_, entry) => {
        expect(new URL(`https://${entry}/`).host).toBe(entry)
        const error = failureOf(
          await allowlist({ MCP_FILE_HOST_ALLOWLIST: entry })
        )

        expect(`${error}`).toContain(`entry "${entry}"`)
        expect(`${error}`).not.toContain('never match')
      }
    )
  })

  describe('McpFileAllowPrivateAddresses', () => {
    it('is off when not set', async () => {
      expect(
        await McpFileAllowPrivateAddresses.pipe(runWith({}), Effect.runPromise)
      ).toBe(false)
    })
  })
})
