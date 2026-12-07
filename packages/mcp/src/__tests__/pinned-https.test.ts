import { execFileSync } from 'node:child_process'
import https from 'node:https'
import type net from 'node:net'
import {
  isPublicAddress,
  pinnedGet,
  type ResolvedAddress,
} from '@lily/mcp/pinned-https'
import { Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

const v4 = (address: string): ResolvedAddress => ({ address, family: 4 })
const v6 = (address: string): ResolvedAddress => ({ address, family: 6 })

// One row or more per range the code refuses, so that dropping a range
// fails its row. Ranges from RFC 6890 and the IANA special-purpose
// registries.
const REFUSED: ReadonlyArray<readonly [string, ResolvedAddress]> = [
  ['0.0.0.0/8, "this network"', v4('0.0.0.0')],
  ['0.0.0.0/8, inside', v4('0.1.2.3')],
  ['10.0.0.0/8, private', v4('10.1.1.1')],
  ['100.64.0.0/10, carrier-grade NAT', v4('100.64.0.1')],
  ['100.64.0.0/10, last address', v4('100.127.255.255')],
  ['127.0.0.0/8, loopback', v4('127.0.0.1')],
  ['127.0.0.0/8, inside', v4('127.1.2.3')],
  ['169.254.0.0/16, link-local and cloud metadata', v4('169.254.169.254')],
  ['172.16.0.0/12, private', v4('172.16.0.1')],
  ['172.16.0.0/12, last address', v4('172.31.255.255')],
  ['192.0.0.0/24, IETF protocol assignments', v4('192.0.0.1')],
  ['192.0.2.0/24, TEST-NET-1', v4('192.0.2.1')],
  ['192.88.99.0/24, 6to4 relay anycast', v4('192.88.99.1')],
  ['192.168.0.0/16, private', v4('192.168.1.1')],
  ['198.18.0.0/15, benchmarking', v4('198.18.0.1')],
  ['198.18.0.0/15, last address', v4('198.19.255.255')],
  ['198.51.100.0/24, TEST-NET-2', v4('198.51.100.7')],
  ['203.0.113.0/24, TEST-NET-3', v4('203.0.113.9')],
  ['224.0.0.0/4, multicast', v4('224.0.0.1')],
  ['224.0.0.0/4, last address', v4('239.255.255.255')],
  ['240.0.0.0/4, reserved', v4('240.0.0.1')],
  ['240.0.0.0/4, broadcast', v4('255.255.255.255')],
  ['::1, loopback', v6('::1')],
  [':: , unspecified', v6('::')],
  ['::ffff:0:0/96, IPv4-mapped loopback', v6('::ffff:127.0.0.1')],
  ['::ffff:0:0/96, IPv4-mapped in hex', v6('::ffff:7f00:1')],
  ['::ffff:0:0/96, IPv4-mapped public', v6('::ffff:8.8.8.8')],
  ['::/96, IPv4-compatible', v6('::127.0.0.1')],
  ['fe80::/10, link-local', v6('fe80::1')],
  ['fc00::/7, unique local', v6('fc00::1')],
  ['fc00::/7, inside', v6('fd12:3456::1')],
  ['64:ff9b::/96, NAT64', v6('64:ff9b::7f00:1')],
  ['64:ff9b:1::/48, local NAT64', v6('64:ff9b:1::1')],
  ['100::/64, discard-only', v6('100::1')],
  ['ff00::/8, multicast', v6('ff02::1')],
  ['2001::/23, Teredo', v6('2001:0:1::1')],
  ['2001::/23, last block', v6('2001:1ff::1')],
  ['2001:db8::/32, documentation', v6('2001:db8::1')],
  ['2002::/16, 6to4', v6('2002:7f00:1::')],
  ['3fff::/20, documentation', v6('3fff::1')],
  ['an IPv6 address labelled IPv4', v4('::1')],
  ['an IPv4-mapped address labelled IPv4', v4('::ffff:127.0.0.1')],
  ['an IPv4 address labelled IPv6', v6('127.0.0.1')],
  ['a private IPv4 address labelled IPv6', v6('10.0.0.1')],
  ['a host name, not an address', v4('files.example')],
]

const PUBLIC: ReadonlyArray<readonly [string, ResolvedAddress]> = [
  ['an IPv4 address', v4('8.8.8.8')],
  ['another IPv4 address', v4('1.1.1.1')],
  ['the address after carrier-grade NAT', v4('100.128.0.1')],
  ['the address before 172.16.0.0/12', v4('172.15.255.255')],
  ['the address after 172.16.0.0/12', v4('172.32.0.1')],
  ['the address after benchmarking', v4('198.20.0.1')],
  ['an IPv6 address', v6('2606:4700:4700::1111')],
  ['another IPv6 address', v6('2a00:1450:4007::200e')],
  ['an IPv6 address in 2001::/16 past Teredo', v6('2001:4860:4860::8888')],
  ['the block after 2001::/23', v6('2001:200::1')],
  ['the block after 3fff::/20', v6('3fff:1000::1')],
  ['an IPv6 address in 2620::/16', v6('2620:4f:8000::1')],
]

describe('isPublicAddress', () => {
  it.each(REFUSED)('refuses %s', (_, address) => {
    expect(isPublicAddress(address)).toBe(false)
  })

  it.each(PUBLIC)('accepts %s', (_, address) => {
    expect(isPublicAddress(address)).toBe(true)
  })
})

/** A throwaway self-signed key and certificate, made by openssl. */
const selfSigned = () => {
  const pem = execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:prime256v1',
      '-nodes',
      '-keyout',
      '-',
      '-out',
      '-',
      '-subj',
      '/CN=pin.invalid',
      '-days',
      '1',
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
  )
  return { key: pem, cert: pem }
}

describe('pinnedGet', () => {
  it('sends the path and the query, and falls back to the next vetted address', async () => {
    const requested: string[] = []
    const server = https.createServer(selfSigned(), (request, response) => {
      requested.push(request.url ?? '')
      response.end()
    })
    await new Promise<void>((listening) =>
      server.listen(0, '127.0.0.1', listening)
    )
    const { port } = server.address() as net.AddressInfo
    // The certificate is self-signed. This test is about what reaches the
    // vetted address, not about the certificate check.
    const verify = process.env.NODE_TLS_REJECT_UNAUTHORIZED
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'
    // Nothing listens on ::1 at this port, so the first address refuses.
    const exit = await Effect.runPromiseExit(
      pinnedGet(
        new URL(
          `https://pin.invalid:${port}/photos/monstera.jpg?sig=a%2Fb&x=1#frag`
        ),
        [v6('::1'), v4('127.0.0.1')],
        'image/jpeg'
      )
    ).finally(() => {
      if (verify === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED
      else process.env.NODE_TLS_REJECT_UNAUTHORIZED = verify
      server.close()
    })

    expect(Exit.isSuccess(exit)).toBe(true)
    expect(requested).toEqual(['/photos/monstera.jpg?sig=a%2Fb&x=1'])
  })
})
