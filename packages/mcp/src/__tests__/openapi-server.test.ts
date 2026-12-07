import { startMcpServer } from '@lily/mcp/__tests__/server'
import Ajv2020 from 'ajv/dist/2020'
import { Array, Record } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

let baseUrl = ''
let stop = () => {}

beforeAll(async () => {
  ;({ baseUrl, stop } = await startMcpServer())
}, 15_000)

afterAll(() => stop())

interface Schema {
  readonly $ref?: string
  readonly properties?: Record<string, unknown>
}

interface Operation {
  readonly security?: ReadonlyArray<Record<string, ReadonlyArray<string>>>
  readonly responses: Record<
    string,
    { readonly content?: Record<string, { readonly schema: Schema }> }
  >
}

const openApiDocument = () =>
  fetch(`${baseUrl}/openapi.json`).then((response) => response.json())

const documentedOperations = async () => {
  const paths: Record<string, Record<string, Operation>> = (
    await openApiDocument()
  ).paths
  return Array.flatMap(Record.toEntries(paths), ([path, item]) =>
    Array.map(Record.toEntries(item), ([method, operation]) => ({
      path,
      method: method.toUpperCase(),
      needsBearer: (operation.security ?? []).length > 0,
      ok: Record.values(operation.responses['200']?.content ?? {}),
    }))
  )
}

describe('the OpenAPI document on the running server', () => {
  it('is served to an anonymous client', async () => {
    const response = await fetch(`${baseUrl}/openapi.json`)

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toMatch(/^application\/json\b/)
    expect((await response.json()).openapi).toMatch(/^3\.1\./)
  })

  it('leaves the MCP endpoint behind the bearer challenge', async () => {
    const response = await fetch(`${baseUrl}/mcp`)

    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource"`
    )
  })

  it('refuses a bearer with a 500 problem while it cannot reach the token store', async () => {
    const response = await fetch(`${baseUrl}/mcp`, {
      headers: { authorization: 'Bearer any-token' },
    })

    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({ code: 'server_error' })
  })

  it('answers an undocumented path with 404', async () => {
    const response = await fetch(`${baseUrl}/openapi.yaml`)

    expect(response.status).toBe(404)
  })

  it('routes every documented operation', async () => {
    const operations = await documentedOperations()
    expect(operations.length).toBeGreaterThan(0)

    for (const { path, method, needsBearer } of operations) {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        redirect: 'manual',
        headers: needsBearer ? { authorization: 'Bearer routing-probe' } : {},
      })
      expect([404, 405], `${method} ${path}`).not.toContain(response.status)
      expect(
        [response.headers.get('deprecation'), response.headers.get('sunset')],
        `${method} ${path} announces a deprecation, which the policy pages must list`
      ).toEqual([null, null])
    }
  })

  it('sends each anonymous GET a body that its documented schema describes', async () => {
    const { components } = await openApiDocument()
    const ajv = new Ajv2020({ strict: false, validateFormats: false })
    const anonymousGets = Array.filter(
      await documentedOperations(),
      ({ method, needsBearer, ok }) =>
        method === 'GET' && !needsBearer && ok.length > 0
    )
    expect(Array.map(anonymousGets, ({ path }) => path).sort()).toEqual([
      '/.well-known/mcp.json',
      '/.well-known/oauth-authorization-server',
      '/.well-known/oauth-protected-resource',
      '/.well-known/oauth-protected-resource/mcp',
      '/health',
      '/mcp/server-card',
      '/openapi.json',
    ])

    for (const { path, ok } of anonymousGets) {
      const response = await fetch(`${baseUrl}${path}`)
      expect(response.status, path).toBe(200)
      const body = await response.json()
      for (const { schema } of ok) {
        const check = ajv.compile({ ...schema, components })
        expect(check(body), `${path}: ${ajv.errorsText(check.errors)}`).toBe(
          true
        )
        const named = Record.keys(
          (schema.$ref === undefined
            ? schema
            : components.schemas[
                schema.$ref.replace('#/components/schemas/', '')
              ]
          ).properties ?? {}
        )
        expect(named, `${path} sends a field its schema does not name`).toEqual(
          expect.arrayContaining(Record.keys(body))
        )
      }
    }
  })
})
