import {
  endpoints,
  placeholderApi,
  requestPath,
} from '@lily/api/__tests__/http/placeholder-api'
import { createMockPgDrizzle } from '@lily/api/__tests__/mocks/pg-drizzle'
import { AdminAuthLive } from '@lily/api/services/admin/middleware.impl'
import { AuthenticationLive } from '@lily/api/services/auth/middleware.impl'
import { ServiceAuthenticationLive } from '@lily/api/services/internal/middleware.impl'
import { Array, ConfigProvider, Layer, Option, pipe, SchemaAST } from 'effect'
import { HttpApiMiddleware } from 'effect/http-api'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/**
 * Every endpoint behind a security middleware, paired with the wire shape
 * that middleware promises when it rejects the request: the `_tag` of its
 * declared error and that error's HTTP status. The 503 an outage produces is
 * not a credential rejection and is covered in auth-middleware-unavailable.
 * Neither is the 403 a valid token gets for a scope it lacks, which is
 * covered in endpoint-scopes.
 */
type SecuredEndpoint = {
  readonly name: string
  readonly method: string
  readonly path: string
  readonly middleware: string
  readonly tag: string
  readonly status: number
}

type ErrorSchema =
  HttpApiMiddleware.AnyService['error'] extends ReadonlySet<infer S> ? S : never

const tagOf = (schema: ErrorSchema): string =>
  pipe(
    Option.fromNullishOr(SchemaAST.resolveAt<string>('identifier')(schema.ast)),
    Option.getOrElse(() => '<untagged>')
  )

const statusOf = (schema: ErrorSchema): number =>
  pipe(
    Option.fromNullishOr(
      SchemaAST.resolveAt<number>('httpApiStatus')(schema.ast)
    ),
    Option.getOrElse(() => 500)
  )

const securedEndpoints: ReadonlyArray<SecuredEndpoint> = pipe(
  endpoints,
  Array.flatMap(({ group, endpoint, middleware }) =>
    pipe(
      Array.fromIterable(middleware),
      Array.filter(HttpApiMiddleware.isSecurity),
      Array.flatMap((security) =>
        pipe(
          Array.fromIterable(security.error),
          Array.filter(
            (schema) =>
              statusOf(schema) !== 503 &&
              tagOf(schema) !== 'InsufficientScopeError'
          ),
          Array.map(
            (schema): SecuredEndpoint => ({
              name: `${group.identifier}.${endpoint.identifier}`,
              method: endpoint.method,
              path: endpoint.path,
              middleware: security.key,
              tag: tagOf(schema),
              status: statusOf(schema),
            })
          )
        )
      )
    )
  )
)

const ConfigLive = ConfigProvider.layer(
  ConfigProvider.fromUnknown({
    JWT_SECRET: 'middleware-error-tag-test-secret',
    SERVICE_TOKEN_SECRET: 'middleware-error-tag-service-secret',
  })
)

const MiddlewareLive = Layer.mergeAll(
  AuthenticationLive,
  AdminAuthLive,
  ServiceAuthenticationLive
).pipe(Layer.provide(createMockPgDrizzle), Layer.provide(ConfigLive))

describe('security middleware errors on the wire', () => {
  let web: ReturnType<typeof placeholderApi>

  beforeAll(() => {
    web = placeholderApi(MiddlewareLive)
  })

  afterAll(async () => {
    await web.dispose()
  })

  it('enumerates the secured endpoints from the live Api', () => {
    const names = Array.map(securedEndpoints, (e) => e.name)
    expect(names).toContain('auth.getCurrentUser')
    expect(names).toContain('plants.getPlants')
    expect(names).toContain('admin.listUsers')
    expect(names).toContain('internal.issueServiceToken')
  })

  it.each(securedEndpoints)(
    '$name ($method $path) rejects a bad credential with $status {_tag: $tag}',
    async ({ method, path, status, tag }) => {
      const response = await web.handler(
        new Request(`http://localhost${requestPath(path)}`, {
          method,
          headers: {
            authorization: 'Bearer not-a-jwt',
            'x-service-secret': 'wrong-service-secret',
          },
        })
      )
      const body: unknown = await response.json()

      expect({ status: response.status, body }).toMatchObject({
        status,
        body: { _tag: tag },
      })
    }
  )
})
