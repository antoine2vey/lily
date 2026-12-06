import { WidgetUri, widgetMeta } from '@lily/mcp/widgets/constants'
import { PlantFilter } from '@lily/shared'
import { Context, Schema } from 'effect'
import { Tool } from 'effect/ai'

export const PlantId = Schema.String.check(Schema.isGUID())

/**
 * Every tool states all four hints, because the library defaults are
 * `destructiveHint: true` and `openWorldHint: true`.
 */
interface ToolHints {
  readonly title: string
  readonly readOnly: boolean
  readonly destructive: boolean
  readonly idempotent: boolean
  readonly openWorld: boolean
}

const READS = {
  readOnly: true,
  destructive: false,
  idempotent: true,
  openWorld: false,
} as const

const ADDS = {
  readOnly: false,
  destructive: false,
  idempotent: false,
  openWorld: false,
} as const

const hints = (h: ToolHints) =>
  Context.make(Tool.Title, h.title).pipe(
    Context.add(Tool.Readonly, h.readOnly),
    Context.add(Tool.Destructive, h.destructive),
    Context.add(Tool.Idempotent, h.idempotent),
    Context.add(Tool.OpenWorld, h.openWorld)
  )

export const ListPlants = Tool.make('list_plants', {
  description:
    'Lists your living plants with their health status, room, and care info. Use filter "dead" to list the cemetery (plants that died, with date and cause).',
  parameters: Schema.Struct({
    filter: Schema.optionalKey(PlantFilter).annotate({
      description:
        'Filter plants: all (default, living only), needsAttention, overdue, or dead (the cemetery)',
    }),
  }),
})
  .annotateMerge(hints({ title: 'List plants', ...READS }))
  .annotate(Tool.Meta, widgetMeta(WidgetUri.plantList))

export const GetPlantDetails = Tool.make('get_plant_details', {
  description:
    'Get detailed information about a specific plant including care schedules and recent history.',
  parameters: Schema.Struct({
    plantId: PlantId.annotate({
      description: 'The plant ID to get details for',
    }),
  }),
})
  .annotateMerge(hints({ title: 'Get plant details', ...READS }))
  .annotate(Tool.Meta, widgetMeta(WidgetUri.plantDetails))

export const GetCareTasks = Tool.make('get_care_tasks', {
  description:
    'Get pending care tasks grouped by overdue, today, and upcoming (7-day window).',
})
  .annotateMerge(hints({ title: 'Get care tasks', ...READS }))
  .annotate(Tool.Meta, widgetMeta(WidgetUri.careTasks))

export const GetOverduePlants = Tool.make('get_overdue_plants', {
  description:
    'Lists plants that are overdue for care with details on what needs attention.',
})
  .annotateMerge(hints({ title: 'Get overdue plants', ...READS }))
  .annotate(Tool.Meta, widgetMeta(WidgetUri.careTasks))

export const CarePlant = Tool.make('care_plant', {
  description:
    'Record a care action (watering, fertilization, misting, or repotting) for a plant.',
  parameters: Schema.Struct({
    plantId: PlantId.annotate({
      description: 'The plant ID to care for',
    }),
    type: Schema.Literals([
      'watering',
      'fertilization',
      'misting',
      'repotting',
    ]).annotate({
      description: 'Type of care action',
    }),
    notes: Schema.optionalKey(Schema.String).annotate({
      description: 'Optional notes about the care',
    }),
  }),
})
  .annotateMerge(hints({ title: 'Log plant care', ...ADDS }))
  .annotate(Tool.Meta, widgetMeta(WidgetUri.careFeedback))

const PLANT_NAME_MAX_LENGTH = 100

export const CreatePlant = Tool.make('create_plant', {
  description:
    'Add a plant to Lily with a watering schedule. Its first watering is due today.',
  parameters: Schema.Struct({
    name: Schema.String.annotate({
      description: `The plant name, up to ${PLANT_NAME_MAX_LENGTH} characters, e.g. "Monstera deliciosa"`,
    }).pipe(
      Schema.decodeTo(
        Schema.Trim.check(
          Schema.isNonEmpty(),
          Schema.isMaxLength(PLANT_NAME_MAX_LENGTH)
        )
      )
    ),
    wateringFrequencyDays: Schema.Int.check(
      Schema.isBetween({ minimum: 1, maximum: 365 })
    ).annotate({
      description: 'Days between waterings',
    }),
    petSafe: Schema.optionalKey(Schema.Boolean).annotate({
      description:
        'True when the plant is safe for cats and dogs. Defaults to false.',
    }),
    canopy: Schema.optionalKey(Schema.Boolean).annotate({
      description:
        "True to add the plant to the user's Canopy, the household they share plants with, so every member gets its reminders. Defaults to false, which adds it to the user's own plants.",
    }),
  }),
}).annotateMerge(hints({ title: 'Add a plant', ...ADDS }))

export const AskPlantQuestion = Tool.make('ask_plant_question', {
  description:
    'Search the plant care knowledge base. Returns relevant care advice from community and expert sources.',
  parameters: Schema.Struct({
    question: Schema.String.annotate({
      description: 'The plant care question to search for',
    }),
    plantName: Schema.optionalKey(Schema.String).annotate({
      description: 'Optional plant name to focus the search (e.g. "Monstera")',
    }),
  }),
}).annotateMerge(hints({ title: 'Ask a plant care question', ...READS }))
