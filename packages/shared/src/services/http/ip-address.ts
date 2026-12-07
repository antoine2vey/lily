import { Schema } from 'effect'

// The patterns of Node's `isIP` (lib/internal/net.js), so the check runs in
// the app bundle too: the app bundles every schema the API contract names,
// and Metro cannot resolve `node:net`. `ip-address.test.ts` compares them with
// `isIP` of the test runtime.
const v4Seg = '(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])'
const v4Str = `(?:${v4Seg}\\.){3}${v4Seg}`
const v6Seg = '(?:[0-9a-fA-F]{1,4})'
const IPV4 = new RegExp(`^${v4Str}$`)
const IPV6 = new RegExp(
  '^(?:' +
    `(?:${v6Seg}:){7}(?:${v6Seg}|:)|` +
    `(?:${v6Seg}:){6}(?:${v4Str}|:${v6Seg}|:)|` +
    `(?:${v6Seg}:){5}(?::${v4Str}|(?::${v6Seg}){1,2}|:)|` +
    `(?:${v6Seg}:){4}(?:(?::${v6Seg}){0,1}:${v4Str}|(?::${v6Seg}){1,3}|:)|` +
    `(?:${v6Seg}:){3}(?:(?::${v6Seg}){0,2}:${v4Str}|(?::${v6Seg}){1,4}|:)|` +
    `(?:${v6Seg}:){2}(?:(?::${v6Seg}){0,3}:${v4Str}|(?::${v6Seg}){1,5}|:)|` +
    `(?:${v6Seg}:){1}(?:(?::${v6Seg}){0,4}:${v4Str}|(?::${v6Seg}){1,6}|:)|` +
    `(?::(?:(?::${v6Seg}){0,5}:${v4Str}|(?::${v6Seg}){1,7}|:))` +
    ')(?:%[0-9a-zA-Z-.:]{1,})?$'
)

/** 4 or 6 for an IPv4 or IPv6 address, 0 for anything else, as `isIP`. */
export const ipVersion = (text: string): 0 | 4 | 6 =>
  IPV4.test(text) ? 4 : IPV6.test(text) ? 6 : 0

/** An IPv4 or IPv6 address as text: what a rate limit may key on. */
export const IpAddress = Schema.String.check(
  Schema.isMaxLength(45),
  Schema.makeFilter((text) => ipVersion(text) !== 0, {
    message: 'Expected an IPv4 or IPv6 address',
  })
)
