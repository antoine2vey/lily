import { describe, expect, it } from 'vitest'

describe('far-zone test projects', () => {
  it.runIf(process.env.TZ)('run in the zone they name', () => {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(
      process.env.TZ
    )
  })
})
