import { Array, Option, Order, pipe, Record } from 'effect'

const MCP_URL = 'https://mcp.withlily.app/mcp'
const OPENAPI_URL = 'https://mcp.withlily.app/openapi.json'
const RESOURCE_METADATA_URL =
  'https://mcp.withlily.app/.well-known/oauth-protected-resource/mcp'

interface Target {
  readonly href: string
  readonly type?: string
}
interface Catalog {
  readonly linkset?: ReadonlyArray<{
    readonly anchor: string
    readonly 'service-desc'?: ReadonlyArray<Target>
  }>
}
interface OpenApiDocument {
  readonly openapi?: unknown
  readonly components?: {
    readonly securitySchemes?: {
      readonly oauth2?: {
        readonly flows?: {
          readonly authorizationCode?: { readonly scopes?: object }
        }
      }
    }
  }
}

export const checkOpenApi = async (
  get: (path: string) => Promise<Response>,
  catalog: Catalog,
  expect: (ok: boolean, message: string) => void
) => {
  const redirect = await get('/openapi.json')
  expect(
    redirect.status === 308 && redirect.headers.get('location') === OPENAPI_URL,
    `/openapi.json: ${redirect.status} to ${redirect.headers.get('location')}, expected 308 to ${OPENAPI_URL}`
  )

  const descriptions = pipe(
    catalog.linkset ?? [],
    Array.findFirst((context) => context.anchor === MCP_URL),
    Option.map((context) => context['service-desc'] ?? []),
    Option.getOrElse((): ReadonlyArray<Target> => [])
  )
  expect(
    Array.some(
      descriptions,
      (target) =>
        target.href === OPENAPI_URL && target.type === 'application/json'
    ),
    `/.well-known/api-catalog has no service-desc ${OPENAPI_URL} (application/json) on ${MCP_URL} (RFC 9727 Appendix A.1)`
  )

  const response = await fetch(OPENAPI_URL).catch(() => undefined)
  if (response === undefined || response.status === 404) {
    console.warn(
      `[agent-check] ${OPENAPI_URL} ${response === undefined ? 'did not answer' : 'answers 404'}: the MCP server that serves it is not deployed yet, so its content was not checked`
    )
    return
  }
  const document: OpenApiDocument = await response.json().catch(() => ({}))
  expect(
    response.status === 200 &&
      (response.headers.get('content-type') ?? '').startsWith(
        'application/json'
      ),
    `${OPENAPI_URL}: ${response.status} ${response.headers.get('content-type')}, expected 200 application/json`
  )
  expect(
    typeof document.openapi === 'string' && document.openapi.startsWith('3.1'),
    `${OPENAPI_URL}: openapi ${String(document.openapi)}, expected 3.1.x`
  )
  const scopes = Record.keys(
    document.components?.securitySchemes?.oauth2?.flows?.authorizationCode
      ?.scopes ?? {}
  )
  const metadata: { readonly scopes_supported?: ReadonlyArray<string> } =
    await fetch(RESOURCE_METADATA_URL)
      .then((r) => r.json())
      .catch(() => ({}))
  const declared = metadata.scopes_supported ?? []
  expect(
    declared.length > 0 &&
      Array.join(Array.sort(scopes, Order.String), ' ') ===
        Array.join(Array.sort(declared, Order.String), ' '),
    `${OPENAPI_URL}: oauth2 scopes ${Array.join(scopes, ', ')}, expected the scopes_supported of ${RESOURCE_METADATA_URL}: ${Array.join(declared, ', ')}`
  )
}
