import { catalogEntry, servedCatalog } from '@lily/mcp/__tests__/mocks/catalog'
import { matchSpecies, SpeciesMatch } from '@lily/mcp/tools/species-match'
import type { LanguageCode } from '@lily/shared'
import { CATALOG } from '@lily/shared/plant-catalog'
import { Array, Record } from 'effect'
import { describe, expect, it } from 'vitest'

const outcome = (species: string, language: LanguageCode = 'en') =>
  SpeciesMatch.$match(matchSpecies(species, servedCatalog(language)), {
    Found: ({ entry, by }) => ({
      found: entry.scientificName,
      by: by.kind,
    }),
    Close: ({ candidates }) => ({
      close: Array.map(candidates, ({ name }) => name),
    }),
    NotFound: () => 'not found',
    NotChecked: ({ failure }) => ({ notChecked: failure }),
  })

describe('matchSpecies', () => {
  it.each(['en', 'fr'] as const)(
    'on a %s account, finds every entry by each of its names and no other entry',
    (language) => {
      const named = Array.flatMap(CATALOG, (row) =>
        Array.map(
          [
            row.scientificName,
            ...Array.map(Record.values(row.translations), ({ name }) => name),
          ],
          (name) => [name, row.scientificName] as const
        )
      )

      expect(
        Array.map(named, ([name]) => {
          const match = matchSpecies(name, servedCatalog(language))
          return [
            name,
            SpeciesMatch.$is('Found')(match)
              ? match.entry.scientificName
              : null,
          ]
        })
      ).toEqual(named)
    }
  )

  it.each([
    ["Epipremnum aureum 'Marble Queen'", 'Epipremnum aureum'],
    ['Monstera deliciosa ‘Thai Constellation’', 'Monstera deliciosa'],
    ['Philodendron hederaceum "Brasil"', 'Philodendron hederaceum'],
  ])(
    'reads %s as a scientific name followed by a cultivar',
    (species, scientificName) => {
      expect(outcome(species)).toEqual({
        found: scientificName,
        by: 'scientific',
      })
    }
  )

  it.each([
    ["Philodendron 'Birkin'", 'Philodendron'],
    ["Monstera 'Peru'", 'Monstera'],
    ["Alocasia 'Black Velvet'", 'Alocasia'],
    ["Dracaena 'Lemon Lime'", 'Dracaena'],
    ['Calathea "Medallion"', 'Calathea'],
    ["Cactus 'Christmas'", 'Cactus'],
    ["Orchid 'Dendrobium'", 'Orchid'],
    ['Philodendron "Pink Princess"', 'Philodendron'],
    ["Peperomia 'Watermelon'", 'Peperomia'],
    ["Lavender 'Rosemary'", 'Lavender'],
    ["Basil 'not, it is Mint'", 'Basil'],
    ["Christmas Cactus 'Thanksgiving'", 'Cactus'],
    ["Snake Plant 'Laurentii'", 'Snake Plant'],
    ["Monstera deliciosa'Albo'", 'Monstera'],
  ])(
    'finds no entry for %s, which is no name followed by a cultivar, and lists %s',
    (species, candidate) => {
      const result = outcome(species)

      expect(result).toEqual({ close: expect.arrayContaining([candidate]) })
    }
  )

  it.each([
    ['Rosemary (Salvia rosmarinus)', 'Salvia rosmarinus'],
    ['**Rosemary** (_Salvia rosmarinus_)', 'Salvia rosmarinus'],
    ['Rosemary \\(Salvia rosmarinus\\)', 'Salvia rosmarinus'],
    ['Salvia rosmarinus (Rosemary)', 'Salvia rosmarinus'],
    ['Rosemary (Salvia rosmarinus) **', 'Salvia rosmarinus'],
    ['Rosemary (Salvia rosmarinus).', 'Salvia rosmarinus'],
  ])(
    'finds the entry that both names of %s belong to',
    (species, scientificName) => {
      expect(outcome(species)).toMatchObject({ found: scientificName })
    }
  )

  it.each([
    ['Rosemary (Salvia rosmarinus) not Mint', ['Rosemary', 'Mint']],
    ['Rosemary (Salvia rosmarinus) 2', ['Rosemary']],
  ])(
    'finds no entry for two names of one entry followed by more, %s',
    (species, close) => {
      expect(outcome(species)).toEqual({ close })
    }
  )

  it.each([
    '- **Rosemary** (_Salvia rosmarinus_): species `Salvia rosmarinus`',
    '**Rosemary** (_Salvia rosmarinus_): species `Salvia rosmarinus`',
    'species `Salvia rosmarinus`',
    '- **Rosemary** (_Salvia rosmarinus_): species `Salvia rosmarinus`.',
    '- **Rosemary** (_Salvia rosmarinus_): Species `Salvia rosmarinus`',
    'Species `Salvia rosmarinus`.',
    'SPECIES `Salvia rosmarinus` **',
  ])('finds the entry a candidate line printed as %s', (species) => {
    expect(outcome(species)).toEqual({
      found: 'Salvia rosmarinus',
      by: 'scientific',
    })
  })

  it.each([
    '- **Rosemary** (_Salvia rosmarinus_): species `Mentha spicata`',
    'Rose: species `Salvia rosmarinus`',
    'species `Salvia rosmarinus` 2',
    '- **Rosemary** (_Salvia rosmarinus_): species `Salvia rosmarinus` or Mint',
    '- **Rosemary** (_Salvia rosmarinus_): subspecies `Salvia rosmarinus`.',
  ])(
    'finds no entry for a candidate line whose names are not all of one entry, %s',
    (species) => {
      expect(outcome(species)).toEqual({
        close: expect.arrayContaining(['Rosemary']),
      })
    }
  )

  it('never reads a genus alone before a cultivar as a scientific name', () => {
    const result = matchSpecies("Phalaenopsis 'Dendrobium'", [
      catalogEntry({ name: 'Moth orchid', scientificName: 'Phalaenopsis' }),
    ])

    expect(SpeciesMatch.$is('Close')(result)).toBe(true)
  })

  it('finds no entry for two names of different entries', () => {
    expect(outcome('Rosemary (Ocimum basilicum)')).toEqual({
      close: ['Basil', 'Rosemary'],
    })
  })

  it('reads a ligature pasted from a document as its letters', () => {
    expect(outcome('ﬁcus lyrata')).toEqual({
      found: 'Ficus lyrata',
      by: 'scientific',
    })
  })

  it.each([
    ['en', 'Crown of thorns'],
    ['fr', 'Couronne de Christ'],
    ['fr', 'Plante carnivore'],
    ['en', 'Plant'],
  ] as const)(
    'on a %s account, lists no entry for %s, whose only shared words tell no species apart',
    (language, species) => {
      expect(outcome(species, language)).toBe('not found')
    }
  )

  it('does not list an entry for the rank word in a variety', () => {
    expect(outcome('Sansevieria trifasciata var. laurentii')).toEqual({
      close: ['Snake Plant'],
    })
  })

  it('does not relate a two-letter word to the words it starts', () => {
    expect(outcome("St. Bernard's lily")).toEqual({ close: ['Peace Lily'] })
  })

  it.each(['???', '🌿', ''])(
    'never finds an entry with an empty scientific name for %j',
    (species) => {
      const result = matchSpecies(species, [
        catalogEntry({ name: '!!!', scientificName: '' }),
      ])

      expect(result).toEqual(SpeciesMatch.NotFound())
    }
  )

  it('lists entries close by name before entries close by family or category, five at most', () => {
    const result = matchSpecies('ivy', [
      catalogEntry({ name: 'Aardvark', category: 'Ivy' }),
      ...Array.map(['Ivy E', 'Ivy D', 'Ivy C', 'Ivy B', 'Ivy A'], (name) =>
        catalogEntry({ name })
      ),
    ])

    expect(result).toEqual(
      SpeciesMatch.Close({
        candidates: Array.map(
          Array.make('Ivy A', 'Ivy B', 'Ivy C', 'Ivy D', 'Ivy E'),
          (name) => catalogEntry({ name })
        ),
      })
    )
  })

  it('lists an entry close by its family or category when no name is close', () => {
    const aardvark = catalogEntry({ name: 'Aardvark', family: 'Ivyaceae' })

    expect(matchSpecies('ivy', [aardvark])).toEqual(
      SpeciesMatch.Close({ candidates: [aardvark] })
    )
  })

  it('checks nothing against an empty catalog', () => {
    expect(matchSpecies('Monstera deliciosa', [])).toEqual(
      SpeciesMatch.NotChecked({ failure: 'empty' })
    )
  })
})
