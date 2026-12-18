import {
  FIXED_RESOURCES,
  RESOURCE_TEMPLATES,
  templateMatchers,
} from '@lily/mcp/resources/registry'
import { Array, pipe, Record, String } from 'effect'
import { describe, expect, it } from 'vitest'

const matchingTemplates = (uri: string) =>
  Array.map(
    Array.getSomes(Array.map(templateMatchers, (match) => match(uri))),
    ({ name }) => name
  )

const sampleUri = (route: string) =>
  pipe(
    route,
    String.replace(/(?<!:):(\w+)/g, 'sample-$1'),
    String.replaceAll('::', ':')
  )

describe('resource registry', () => {
  it.each(Record.toEntries(RESOURCE_TEMPLATES))(
    'routes a %s URI to that template alone',
    (name, { route }) => {
      expect(matchingTemplates(sampleUri(route))).toEqual([name])
    }
  )

  it.each(Record.values(FIXED_RESOURCES))(
    'routes the fixed URI $uri to no template',
    ({ uri }) => {
      expect(matchingTemplates(uri)).toEqual([])
    }
  )
})
