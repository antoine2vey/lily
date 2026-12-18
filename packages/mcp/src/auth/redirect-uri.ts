import { Array, Schema } from 'effect'

const SCRIPT_SCHEMES = new Set(['javascript:', 'data:', 'vbscript:'])

// Custom schemes stay allowed: native MCP clients register `myapp://...`
export const RedirectUri = Schema.String.check(
  Schema.makeFilter(
    (uri) => URL.canParse(uri) && !SCRIPT_SCHEMES.has(new URL(uri).protocol),
    { message: 'Expected an absolute, non-script redirect URI' }
  )
).annotate({
  description: `An absolute URI whose scheme is not ${Array.join(Array.fromIterable(SCRIPT_SCHEMES), ' ')}`,
})
