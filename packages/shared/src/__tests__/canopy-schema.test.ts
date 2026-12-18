import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  CANOPY_INVITE_TOKEN_LENGTH,
  CANOPY_NAME_MAX_LENGTH,
  CanopyInviteTokenRequest,
  CreateCanopyRequest,
} from '../domains/canopy/schema'

describe('CreateCanopyRequest', () => {
  it('trims the name', () => {
    expect(
      Schema.decodeSync(CreateCanopyRequest)({ name: '  Home  ' })
    ).toEqual({ name: 'Home' })
  })

  it('rejects a blank or overlong name', () => {
    expect(() =>
      Schema.decodeSync(CreateCanopyRequest)({ name: '   ' })
    ).toThrow()
    expect(() =>
      Schema.decodeSync(CreateCanopyRequest)({
        name: 'a'.repeat(CANOPY_NAME_MAX_LENGTH + 1),
      })
    ).toThrow()
  })
})

describe('CanopyInviteTokenRequest', () => {
  it('takes a token of the issued length and refuses a longer one', () => {
    const token = 'a'.repeat(CANOPY_INVITE_TOKEN_LENGTH)
    expect(Schema.decodeSync(CanopyInviteTokenRequest)({ token })).toEqual({
      token,
    })
    expect(() =>
      Schema.decodeSync(CanopyInviteTokenRequest)({ token: `${token}a` })
    ).toThrow()
  })
})
