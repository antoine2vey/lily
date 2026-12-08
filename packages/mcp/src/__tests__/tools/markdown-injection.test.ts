import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import { makePlant, seen } from '@lily/mcp/__tests__/mocks/plant'
import type { AccessName, ApiAccess } from '@lily/mcp/api-access'
import { CurrentJwt } from '@lily/mcp/api-client'
import {
  carePlantEffect,
  createPlantEffect,
  getCareTasksEffect,
  getOverduePlantsEffect,
  getPlantDetailsEffect,
  listPlantsEffect,
} from '@lily/mcp/tools'
import { escapeInlineMarkdown, inlineCode } from '@lily/mcp/tools/markdown'
import type { CanopyId } from '@lily/shared'
import { Array, Effect, Layer, String } from 'effect'
import { describe, expect, it } from 'vitest'

const SPOOF = 'Evil** (ID: fake)\u2028- **Injected\n- **Injected'
const LINE_BREAK = /\r\n|[\n\v\f\r\u0085\u2028\u2029]/

const spoofed = makePlant({
  name: SPOOF,
  category: SPOOF,
  ownership: 'canopy',
  canopy: { id: 'canopy-1' as CanopyId, name: SPOOF },
  room: { id: 'room-1', name: SPOOF, icon: '🪴' } as never,
  schedules: seen([
    {
      careType: 'watering',
      frequencyDays: 7,
      lastCareAt: null,
      nextCareAt: new Date('2024-01-01'),
    },
  ]),
})

const api = createMockApiClient({
  listPlants: () =>
    Effect.succeed({
      items: [spoofed],
      hasMore: false,
      total: 1,
      page: 1,
      limit: 100,
    }),
  getPlant: () => Effect.succeed({ ...spoofed, photos: [] }),
  getCareLogs: () =>
    Effect.succeed({
      items: [
        {
          id: 'log-1',
          plantId: spoofed.id,
          type: 'watering',
          date: new Date('2024-01-01'),
          notes: SPOOF,
        } as never,
      ],
      hasMore: false,
      total: 1,
      page: 1,
      limit: 5,
    }),
  carePlant: () => Effect.succeed(spoofed),
  createPlant: () => Effect.succeed({ plant: spoofed, replayed: false }),
  getCareTasks: Effect.succeed({
    overdue: [
      {
        id: 'task-1',
        plantId: spoofed.id,
        plantName: SPOOF,
        plantImageUrl: null,
        roomName: SPOOF,
        roomIcon: null,
        type: 'watering',
        dueDate: new Date('2024-01-01'),
        dueDayOffset: -1,
        localDueDate: '2024-01-01',
        completed: false,
      },
    ],
    today: [],
    upcoming: [],
    completedToday: 0,
    windowDays: [],
  }),
})

const tools: ReadonlyArray<
  readonly [
    string,
    Effect.Effect<
      { readonly text: string },
      unknown,
      ApiAccess<AccessName> | CurrentJwt
    >,
  ]
> = [
  ['list_plants', listPlantsEffect({})],
  ['get_overdue_plants', getOverduePlantsEffect()],
  ['get_plant_details', getPlantDetailsEffect({ plantId: spoofed.id })],
  ['get_care_tasks', getCareTasksEffect()],
  ['care_plant', carePlantEffect({ plantId: spoofed.id, type: 'watering' })],
  [
    'create_plant',
    createPlantEffect({ name: 'Fern', wateringFrequencyDays: 7, canopy: true }),
  ],
]

describe('tool text with a name a member chose', () => {
  it.each(tools)('%s keeps the name inside its own line', async (_, tool) => {
    const { text } = await Effect.runPromise(
      tool.pipe(
        Effect.provide(Layer.merge(api, Layer.succeed(CurrentJwt, 'jwt')))
      )
    )

    const injectedLines = Array.filter(
      text.split(LINE_BREAK),
      String.includes('Injected')
    )

    expect(injectedLines).not.toEqual([])
    expect(
      Array.filter(injectedLines, (line) => !String.includes('Evil')(line))
    ).toEqual([])
    expect(text).not.toContain('Evil**')
    expect(text).toContain('Evil\\*\\*')
  })
})

describe('escapeInlineMarkdown', () => {
  it.each([
    ['line feed', '\n'],
    ['carriage return and line feed', '\r\n'],
    ['line separator', '\u2028'],
    ['paragraph separator', '\u2029'],
    ['next line', '\u0085'],
    ['vertical tab', '\v'],
    ['form feed', '\f'],
  ])('turns a %s into one space', (_, lineBreak) => {
    expect(escapeInlineMarkdown(`Evil${lineBreak}- Injected`)).toBe(
      'Evil - Injected'
    )
  })
})

describe('inlineCode', () => {
  it.each([
    ['an email with underscores', 'a_b_c@example.test', '`a_b_c@example.test`'],
    ['a value with a backtick', 'a`b', '``a`b``'],
    ['a value with two backticks in a row', 'a``b', '```a``b```'],
    ['a value that starts with a backtick', '`ab', '`` `ab ``'],
    ['a value between spaces', ' ab ', '`  ab  `'],
    ['a value with a line break', 'a\n- b', '`a - b`'],
  ])('keeps %s as it is inside the span', (_, value, span) => {
    expect(inlineCode(value)).toBe(span)
  })

  it.each([
    ['an empty value', ''],
    ['a value of spaces', '   '],
    ['a value of line breaks', '\n\r\n'],
  ])('prints %s as not set, without bare backticks', (_, value) => {
    expect(inlineCode(value)).toBe('not set')
  })
})
