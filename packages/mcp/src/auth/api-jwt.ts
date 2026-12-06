import { SCOPES_SUPPORTED, type Scope } from '@lily/shared/auth'
import {
  Array,
  DateTime,
  String as EffectString,
  Option,
  pipe,
  Schema,
} from 'effect'

const ApiJwtPayload = Schema.StringFromBase64Url.pipe(
  Schema.decodeTo(
    Schema.fromJsonString(
      Schema.Struct({
        exp: Schema.optionalKey(Schema.Finite),
        scope: Schema.optionalKey(Schema.String),
      })
    )
  )
)

/**
 * The claims of an API JWT, decoded without signature verification. The API
 * server is the authoritative verifier: `exp` only renews the token early,
 * and `scope` only checks what the API issued.
 */
const claimsOf = (jwt: string) =>
  pipe(
    Array.get(EffectString.split(jwt, '.'), 1),
    Option.flatMap(Schema.decodeUnknownOption(ApiJwtPayload))
  )

/** Whether the JWT expired, or carries no `exp` the server can read. */
export const isJwtExpired = (jwt: string): boolean => {
  const nowSeconds = Math.floor(
    DateTime.toEpochMillis(DateTime.nowUnsafe()) / 1000
  )
  return pipe(
    claimsOf(jwt),
    Option.flatMap((claims) => Option.fromNullishOr(claims.exp)),
    Option.match({
      onNone: () => true,
      onSome: (exp) => exp <= nowSeconds,
    })
  )
}

/**
 * The scopes the API signed `jwt` for, each once. `None` when the token has
 * no `scope` claim, as an app token, or names a scope the server does not
 * know.
 */
export const scopesOf = (jwt: string): Option.Option<ReadonlyArray<Scope>> =>
  pipe(
    claimsOf(jwt),
    Option.flatMap((claims) => Option.fromNullishOr(claims.scope)),
    Option.map(EffectString.split(' ')),
    Option.flatMap((claimed) =>
      Array.every(claimed, (scope) => Array.contains(SCOPES_SUPPORTED, scope))
        ? Option.some(
            Array.filter(SCOPES_SUPPORTED, (scope) =>
              Array.contains(claimed, scope)
            )
          )
        : Option.none()
    )
  )

/**
 * Whether the API signed `jwt` for exactly `scopes`. An API that predates
 * scoped sessions ignores them and signs an app token, which the server must
 * not keep for a connection.
 */
export const isScopedTo = (
  jwt: string,
  scopes: ReadonlyArray<Scope>
): boolean =>
  Option.exists(
    scopesOf(jwt),
    (signed) =>
      Array.every(signed, (scope) => Array.contains(scopes, scope)) &&
      Array.every(scopes, (scope) => Array.contains(signed, scope))
  )
