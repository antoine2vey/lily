import { Array, Option, pipe } from 'effect'

/** This server's resource indicator (RFC 8707), its MCP endpoint. */
export const resourceOf = (serverUrl: string) => `${serverUrl}/mcp`

export const parseUrl = (value: string) =>
  URL.canParse(value) ? Option.some(new URL(value)) : Option.none()

/**
 * The resource to store for a `resource` a client sent, or none when it names
 * another server. The MCP endpoint, with or without a trailing slash, and the
 * bare server URL all store the MCP endpoint, compared as URLs.
 */
export const canonicalResource = (serverUrl: string, value: string) => {
  const resource = resourceOf(serverUrl)
  const accepted = Array.getSomes(
    Array.map([resource, `${resource}/`, serverUrl], (form) =>
      Option.map(parseUrl(form), (url) => url.href)
    )
  )
  return pipe(
    parseUrl(value),
    Option.filter((url) => Array.contains(accepted, url.href)),
    Option.as(resource)
  )
}
