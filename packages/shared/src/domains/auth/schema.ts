import { Schema } from 'effect'

import { StoredZoneName } from '../common/date/zone-name'
import { LanguageCode, UserRole, UserStatus } from '../user/schema'

export * from './scopes'

/** An address a magic link may go to, once trimmed and lower-cased. */
export const EmailAddress = Schema.String.check(
  Schema.isPattern(/^[^\s@]+@[^\s@]+\.[^\s@]+$/),
  Schema.isMaxLength(254)
)

export const MagicLinkRequest = Schema.Struct({
  email: Schema.String,
  language: Schema.optional(LanguageCode),
})

export const MagicLinkVerifyRequest = Schema.Struct({
  code: Schema.String,
  timezone: Schema.optional(Schema.String),
  language: Schema.optional(LanguageCode),
})

export const UsernameRequest = Schema.Struct({
  username: Schema.String,
})

export const OAuthProvider = Schema.Literals(['apple', 'google'])
export type OAuthProvider = typeof OAuthProvider.Type

export const OAuthFullName = Schema.Struct({
  givenName: Schema.optional(Schema.NullOr(Schema.String)),
  familyName: Schema.optional(Schema.NullOr(Schema.String)),
})

export const OAuthSignInRequest = Schema.Struct({
  provider: OAuthProvider,
  idToken: Schema.String,
  fullName: Schema.optional(OAuthFullName),
  timezone: Schema.optional(Schema.String),
  language: Schema.optional(LanguageCode),
})
export type OAuthSignInRequest = typeof OAuthSignInRequest.Type

export const RefreshTokenRequest = Schema.Struct({
  refreshToken: Schema.String,
})

export const UserProfile = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  name: Schema.NullOr(Schema.String),
  firstName: Schema.NullOr(Schema.String),
  lastName: Schema.NullOr(Schema.String),
  username: Schema.optional(Schema.String),
  timezone: Schema.optional(StoredZoneName),
  createdAt: Schema.DateFromString,
  updatedAt: Schema.DateFromString,
  role: UserRole,
  status: UserStatus,
})

export const AuthResponse = Schema.Struct({
  user: UserProfile,
  accessToken: Schema.String,
  refreshToken: Schema.String,
  expiresIn: Schema.Finite,
})

export const RefreshTokenResponse = Schema.Struct({
  accessToken: Schema.String,
  refreshToken: Schema.String,
  expiresIn: Schema.Finite,
})

export const MagicLinkSentResponse = Schema.Struct({
  message: Schema.String,
  instantCode: Schema.optional(Schema.String),
})

export const LogoutResponse = Schema.Struct({
  message: Schema.String,
})

export type MagicLinkRequest = typeof MagicLinkRequest.Type
export type MagicLinkVerifyRequest = typeof MagicLinkVerifyRequest.Type
export type UsernameRequest = typeof UsernameRequest.Type
export type RefreshTokenRequest = typeof RefreshTokenRequest.Type
export type AuthResponse = typeof AuthResponse.Type
export type RefreshTokenResponse = typeof RefreshTokenResponse.Type
export type UserProfile = typeof UserProfile.Type
export type MagicLinkSentResponse = typeof MagicLinkSentResponse.Type
export type LogoutResponse = typeof LogoutResponse.Type
