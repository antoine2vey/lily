import { startApp } from '@lily/mcp/__tests__/app'
import { SERVER_INSTRUCTIONS } from '@lily/mcp/instructions'
import {
  CreatePlant,
  IdentifyPlant,
  PHOTO_AFTER_CREATE,
  SearchPlantCatalog,
} from '@lily/mcp/tools/definitions'
import { TOOL_SCOPES } from '@lily/mcp/tools/scopes'
import { Array, Record } from 'effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const FEATURELESS = { clientInfo: { name: 'claude-ai', version: '0.1.0' } }

const toolNamesIn = (text: string) =>
  Array.dedupe(text.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? [])

let app: ReturnType<typeof startApp>
beforeEach(() => {
  app = startApp()
})
afterEach(() => app.dispose())

describe('server instructions', () => {
  it('reach a client without features on initialize', async () => {
    const response = await app.post('token-all', {
      jsonrpc: '2.0',
      id: 0,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        ...FEATURELESS,
      },
    })

    expect(response.status).toBe(200)
    expect((await response.json()).result.instructions).toBe(
      SERVER_INSTRUCTIONS
    )
  })

  it('point a client without identify_plant at tools it is listed', async () => {
    const session = await app.openSession(
      'token-all',
      '2025-06-18',
      FEATURELESS
    )
    const response = await app.post(
      'token-all',
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      session
    )
    const listed = Array.map(
      (await response.json()).result.tools as ReadonlyArray<{ name: string }>,
      ({ name }) => name
    )

    expect(listed).not.toContain('identify_plant')
    expect(listed).toEqual(
      expect.arrayContaining(['search_plant_catalog', 'create_plant'])
    )
  })

  it.each([
    ['the instructions', SERVER_INSTRUCTIONS],
    ['the catalog search', SearchPlantCatalog.description ?? ''],
  ])('name only registered tools in %s', (_, text) => {
    const named = toolNamesIn(text)

    expect(named).toContain('identify_plant')
    expect(Array.difference(named, Record.keys(TOOL_SCOPES))).toEqual([])
  })

  it.each([
    ['the instructions', SERVER_INSTRUCTIONS],
    ['the create_plant description', CreatePlant.description ?? ''],
    ['the identify_plant description', IdentifyPlant.description ?? ''],
  ])(
    'send an attached photo to set_plant_photo after create_plant in %s',
    (_, text) => {
      expect(text).toContain(PHOTO_AFTER_CREATE)
    }
  )
})
