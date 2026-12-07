import dns from 'node:dns/promises'
import type { IncomingHttpHeaders } from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { Readable } from 'node:stream'
import { Array, Effect, Match, Option, pipe, Schema, String } from 'effect'

export interface ResolvedAddress {
  readonly address: string
  readonly family: 4 | 6
}

export interface PinnedResponse {
  readonly status: number
  readonly headers: IncomingHttpHeaders
  readonly body: ReadableStream<Uint8Array>
}

/** The lookup or the connection failed. The caller names what it was for. */
export class Unreachable extends Schema.TaggedError<
  Unreachable,
  { readonly brand: unique symbol }
>()('Unreachable', {}) {}

// The brackets of an IPv6 literal are URL syntax, not part of the address.
export const bareHostname = (url: URL) =>
  pipe(url.hostname, String.startsWith('['))
    ? url.hostname.slice(1, -1)
    : url.hostname

export const lookupAddresses = (hostname: string) =>
  Effect.tryPromise({
    try: () => dns.lookup(hostname, { all: true, verbatim: true }),
    catch: () => new Unreachable(),
  }).pipe(
    Effect.map(
      Array.map(
        ({ address, family }): ResolvedAddress => ({
          address,
          family: family === 6 ? 6 : 4,
        })
      )
    )
  )

/**
 * A GET that connects only to `addresses`, never to a fresh lookup of the
 * URL's host, and follows no redirect.
 */
export const pinnedGet = (
  url: URL,
  addresses: Array.NonEmptyReadonlyArray<ResolvedAddress>,
  accept: string
) =>
  Effect.callback<PinnedResponse, Unreachable>((resume) => {
    // TLS still checks the certificate and SNI against the URL's host; only
    // the addresses come from the vetted lookup. With all of them, the
    // runtime falls back from an unreachable IPv6 address to IPv4.
    const request = https.request(
      {
        host: bareHostname(url),
        port: url.port === '' ? 443 : Number(url.port),
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers: { accept },
        agent: false,
        lookup: (_hostname, options, callback) =>
          options.all
            ? callback(null, Array.fromIterable(addresses))
            : callback(null, addresses[0].address, addresses[0].family),
      },
      (response) =>
        resume(
          Effect.succeed({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Readable.toWeb(response) as ReadableStream<Uint8Array>,
          })
        )
    )
    request.on('error', () => resume(Effect.fail(new Unreachable())))
    request.end()
    return Effect.sync(() => request.destroy())
  })

const subnets = (
  entries: ReadonlyArray<readonly [string, number, 'ipv4' | 'ipv6']>
) => {
  const list = new net.BlockList()
  for (const [network, prefix, type] of entries) {
    list.addSubnet(network, prefix, type)
  }
  return list
}

// RFC 6890 and the IANA special-purpose registries. IPv6 is refused outside
// 2000::/3, which also covers IPv4-mapped and NAT64 addresses, ULA and
// link-local.
const SPECIAL_PURPOSE = subnets([
  ['0.0.0.0', 8, 'ipv4'],
  ['10.0.0.0', 8, 'ipv4'],
  ['100.64.0.0', 10, 'ipv4'],
  ['127.0.0.0', 8, 'ipv4'],
  ['169.254.0.0', 16, 'ipv4'],
  ['172.16.0.0', 12, 'ipv4'],
  ['192.0.0.0', 24, 'ipv4'],
  ['192.0.2.0', 24, 'ipv4'],
  ['192.88.99.0', 24, 'ipv4'],
  ['192.168.0.0', 16, 'ipv4'],
  ['198.18.0.0', 15, 'ipv4'],
  ['198.51.100.0', 24, 'ipv4'],
  ['203.0.113.0', 24, 'ipv4'],
  ['224.0.0.0', 4, 'ipv4'],
  ['240.0.0.0', 4, 'ipv4'],
  ['2001::', 23, 'ipv6'],
  ['2001:db8::', 32, 'ipv6'],
  ['2002::', 16, 'ipv6'],
  ['3fff::', 20, 'ipv6'],
])
const GLOBAL_UNICAST_IPV6 = subnets([['2000::', 3, 'ipv6']])
const LOOPBACK = subnets([
  ['127.0.0.0', 8, 'ipv4'],
  ['::1', 128, 'ipv6'],
])

// The version comes from the address text, not from the resolver's family
// label, so `::1` labelled IPv4 is still IPv6 loopback.
const versionOf = (address: string) =>
  Match.value(net.isIP(address)).pipe(
    Match.when(4, () => Option.some('ipv4' as const)),
    Match.when(6, () => Option.some('ipv6' as const)),
    Match.orElse(() => Option.none())
  )

export const isPublicAddress = ({ address }: ResolvedAddress) =>
  Option.exists(
    versionOf(address),
    (type) =>
      (type === 'ipv4' || GLOBAL_UNICAST_IPV6.check(address, 'ipv6')) &&
      !SPECIAL_PURPOSE.check(address, type)
  )

export const isLoopback = ({ address }: ResolvedAddress) =>
  Option.exists(versionOf(address), (type) => LOOPBACK.check(address, type))
