import { describe, expect, it } from 'vitest'

describe('far-zone test projects', () => {
  it('run in the zone they name', ({ task }) => {
    const project = task.file.projectName
    if (project === 'machine zone') return
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(project)
  })
})
