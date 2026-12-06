import { SignJWT } from 'jose'

const SECRET = new TextEncoder().encode('test-jwt-secret-of-at-least-32-bytes')

/**
 * An API JWT signed the way the API signs one, with base64url segments.
 * `scopes` null leaves out the `scope` claim, as an app token does.
 */
export const signApiJwt = ({
  email = 'alice@example.com',
  scopes,
  expiresIn = 3600,
}: {
  readonly email?: string
  readonly scopes: ReadonlyArray<string> | null
  readonly expiresIn?: number
}) =>
  new SignJWT({
    email,
    ...(scopes === null ? {} : { scope: scopes.join(' ') }),
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject('8f2c6d1e-4b7a-4c3e-9d5f-1a2b3c4d5e6f')
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + expiresIn)
    .sign(SECRET)
