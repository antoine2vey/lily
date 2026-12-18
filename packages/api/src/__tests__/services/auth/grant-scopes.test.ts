import {
  Grant,
  grantOf,
  normalizeGrantScopes,
} from '@lily/api/services/auth/middleware.types'
import type { Scope } from '@lily/shared/auth'
import { Option } from 'effect'
import { describe, expect, it } from 'vitest'

describe('normalizeGrantScopes', () => {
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
