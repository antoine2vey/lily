import {
  Grant,
  grantOf,
  normalizeGrantScopes,
} from '@lily/api/services/auth/middleware.types'
import type { Scope } from '@lily/shared/auth'
import { Option } from 'effect'
import { describe, expect, it } from 'vitest'

describe('normalizeGrantScopes', () => {
  it('keeps each scope once, in registry order', () => {
    expect(
      normalizeGrantScopes(
        Option.some(['knowledge:read', 'plants:read', 'knowledge:read'])
      )
    ).toEqual(Option.some(['plants:read', 'knowledge:read']))
  })

  it('keeps the app session the app session', () => {
    expect(normalizeGrantScopes(Option.none())).toEqual(Option.none())
  })

  it('never turns a connection with no scope it knows into the app', () => {
    // A scope dropped from the registry, still in a stored row or a request.
    const retired = 'plants:admin' as Scope

    const normalized = normalizeGrantScopes(Option.some([retired]))

    expect(normalized).toEqual(Option.some([retired]))
    expect(grantOf(normalized)).toEqual(
      Grant.Connection({ scopes: new Set([retired]) })
    )
  })
})
