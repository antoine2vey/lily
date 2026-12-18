import { RequiresFeatures } from '@lily/mcp/client-features'
import { WidgetUri, widgetMeta } from '@lily/mcp/widgets/constants'
import {
  CareDay,
  LanguageCode,
  PlantFilter,
  StoredText,
  TimeString,
} from '@lily/shared'
import {
  CARE_INTERVAL_MAX_DAYS,
  PLANT_DEATH_NOTE_MAX_LENGTH,
  PlantDeathCause,
} from '@lily/shared/plant'
import { Context, DateTime, Option, Schema } from 'effect'
import { Tool } from 'effect/ai'

export const PlantId = Schema.String.check(Schema.isGUID())

const RoomId = Schema.String.check(Schema.isGUID())

const CareLogId = Schema.String.check(Schema.isGUID())

/**
 * Free text the API stores, so a NUL is refused here with the field's name
 * instead of reaching the API's empty 400. The description sits on the
 * string before the check, because the JSON schema drops the annotations
 * of a check it cannot express.
 */
const storedText = (description: string, encoded = Schema.String) =>
  encoded.annotate({ description }).pipe(Schema.decodeTo(StoredText))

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

/** Sets a record to the values given, so calling it again changes nothing. */
const CHANGES = {
  readOnly: false,
  destructive: false,
  idempotent: true,
  openWorld: false,
} as const

/** Removes a record or moves a plant to the cemetery. */
const DELETES = {
  readOnly: false,
  destructive: true,
  idempotent: true,
  openWorld: false,
} as const

const hints = (h: ToolHints) =>
  Context.make(Tool.Title, h.title).pipe(
    Context.add(Tool.Readonly, h.readOnly),
    Context.add(Tool.Destructive, h.destructive),
    Context.add(Tool.Idempotent, h.idempotent),
    Context.add(Tool.OpenWorld, h.openWorld)
  )

/**
 * What to do with a photo the user attached once its plant is added. The
 * create_plant and identify_plant descriptions, identify_plant's result and
 * the server instructions all carry it.
 */
export const PHOTO_AFTER_CREATE =
  "When the user attached a photo of the plant and set_plant_photo is among your tools, call set_plant_photo after create_plant, with the new plant's ID and the same file, so the photo becomes the plant's photo in Lily."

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
    notes: Schema.optionalKey(storedText('Optional notes about the care')),
  }),
})
  .annotateMerge(hints({ title: 'Log plant care', ...ADDS }))
  .annotate(Tool.Meta, widgetMeta(WidgetUri.careFeedback))

const PLANT_NAME_MAX_LENGTH = 100

const trimmedName = (maxLength: number, example: string) =>
  storedText(`Up to ${maxLength} characters, e.g. "${example}"`).pipe(
    Schema.decodeTo(
      Schema.Trim.check(Schema.isNonEmpty(), Schema.isMaxLength(maxLength))
    )
  )

export const FrequencyDays = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: CARE_INTERVAL_MAX_DAYS })
)

export const CreatePlant = Tool.make('create_plant', {
  description: `Add a plant to Lily with a watering schedule. Its first watering is due today. When the user shares a photo of the plant, call identify_plant with it if identify_plant is among your tools. Otherwise identify the species yourself, tell the user your guess, and pass it as species. This tool takes no image. ${PHOTO_AFTER_CREATE} A species has one of three outcomes. If it is exactly the scientific name or a common name in any language of a Lily catalog entry, ignoring case, accents and punctuation, Lily adds the plant with that entry's care. A scientific name followed by a quoted cultivar, as in "Epipremnum aureum 'Marble Queen'", counts as that scientific name. If it is not, but close catalog entries exist, Lily adds nothing and lists up to five of them, each with the species to send for it: ask the user which one it is, then call create_plant again with that species, or without species to add the plant by its name with your values. If no entry is close, or Lily cannot read its catalog, Lily adds the plant with your values and says why: change its care with update_plant, and do not call create_plant for it again. Without species, Lily adds the plant with your values and does not read the catalog. A call with the same arguments as one in the last 24 hours returns the plant already added and adds nothing. To add two identical plants, give each its own name, such as Pothos and Pothos 2.`,
  parameters: Schema.Struct({
    name: storedText(
      `The plant name, up to ${PLANT_NAME_MAX_LENGTH} characters, e.g. "Monstera deliciosa"`
    ).pipe(
      Schema.decodeTo(
        Schema.Trim.check(
          Schema.isNonEmpty(),
          Schema.isMaxLength(PLANT_NAME_MAX_LENGTH)
        )
      )
    ),
    wateringFrequencyDays: FrequencyDays.annotate({
      description: 'Days between waterings',
    }),
    species: Schema.optionalKey(
      storedText(
        `The species, by its scientific or common name, up to ${PLANT_NAME_MAX_LENGTH} characters, e.g. "Monstera deliciosa" or "pothos". Only an exact catalog name applies catalog care, and the result names the name that matched. A near miss adds nothing and lists close entries with the species to send for each. Leave it out to add the plant by its name without the catalog.`
      ).pipe(
        Schema.decodeTo(
          Schema.Trim.check(
            Schema.isNonEmpty(),
            Schema.isMaxLength(PLANT_NAME_MAX_LENGTH)
          )
        )
      )
    ),
    petSafe: Schema.optionalKey(Schema.Boolean).annotate({
      description:
        "True when the plant is safe for cats and dogs. A plant matched in the catalog takes the catalog's pet safety, unless the catalog rates it pet safe and you pass false, which stores it as not pet safe. Any other plant keeps the value you give, unchecked, and is not marked safe without it.",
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
    question: storedText('The plant care question to search for'),
    plantName: Schema.optionalKey(
      storedText('Optional plant name to focus the search (e.g. "Monstera")')
    ),
  }),
}).annotateMerge(hints({ title: 'Ask a plant care question', ...READS }))

export const ListRooms = Tool.make('list_rooms', {
  description:
    'Lists your rooms and your Canopy rooms with how many plants each one holds.',
}).annotateMerge(hints({ title: 'List rooms', ...READS }))

export const CARE_HISTORY_MAX = 50

export const GetCareHistory = Tool.make('get_care_history', {
  description:
    "Lists logged care actions, newest first, each with the log ID that undo_care_log takes. With plantId it lists that plant's history. Without it, it lists the recent care on your plants and your Canopy's plants.",
  parameters: Schema.Struct({
    plantId: Schema.optionalKey(PlantId).annotate({
      description:
        "The plant ID. Leave it out for the recent care on your plants and your Canopy's plants.",
    }),
    limit: Schema.optionalKey(
      Schema.Int.check(
        Schema.isBetween({ minimum: 1, maximum: CARE_HISTORY_MAX })
      )
    ).annotate({
      description: `How many care actions to list, 1 to ${CARE_HISTORY_MAX}. Defaults to 20.`,
    }),
  }),
}).annotateMerge(hints({ title: 'Get care history', ...READS }))

const CATALOG_QUERY_MAX_LENGTH = 100

export const SearchPlantCatalog = Tool.make('search_plant_catalog', {
  description:
    "Searches Lily's plant catalog by common name, scientific name, family or category, and returns each species with its care needs. To name a plant from a photo when identify_plant is not among your tools, identify it yourself from the photo and search for your guess here.",
  parameters: Schema.Struct({
    query: storedText(
      `What to search for, up to ${CATALOG_QUERY_MAX_LENGTH} characters, e.g. "monstera" or "succulent"`,
      Schema.String.check(
        Schema.isMinLength(1),
        Schema.isMaxLength(CATALOG_QUERY_MAX_LENGTH)
      )
    ).pipe(
      Schema.decodeTo(
        Schema.Trim.check(
          Schema.isNonEmpty(),
          Schema.isMaxLength(CATALOG_QUERY_MAX_LENGTH)
        )
      )
    ),
  }),
}).annotateMerge(hints({ title: 'Search the plant catalog', ...READS }))

export const GetVacation = Tool.make('get_vacation', {
  description:
    'Tells whether you have a vacation set in Lily, and its first and last day. Lily sends no care reminders while you are away.',
}).annotateMerge(hints({ title: 'Get vacation', ...READS }))

export const GetAccount = Tool.make('get_account', {
  description:
    'Shows your Lily account: name, timezone, reminder time and notification settings, your plan and its plant limit.',
}).annotateMerge(hints({ title: 'Get account', ...READS }))

const changesSomething = <A extends object>(keys: ReadonlyArray<keyof A>) =>
  Schema.makeFilter<A>(
    (params) =>
      keys.some((key) => params[key] !== undefined) ||
      `Pass at least one of ${keys.join(', ')}`
  )

const stopsWithNull = (careAction: string) =>
  Schema.optionalKey(Schema.NullOr(FrequencyDays)).annotate({
    description: `Days between ${careAction}, or null to stop scheduling it`,
  })

const UpdatePlantChanges = [
  'name',
  'roomId',
  'wateringFrequencyDays',
  'fertilizationFrequencyDays',
  'mistingFrequencyDays',
  'repottingFrequencyDays',
] as const

export const UpdatePlant = Tool.make('update_plant', {
  description:
    'Changes a plant: its name, its room, or how often it needs watering, fertilizing, misting or repotting. Only the fields you pass change.',
  parameters: Schema.Struct({
    plantId: PlantId.annotate({ description: 'The plant ID to change' }),
    name: Schema.optionalKey(
      trimmedName(PLANT_NAME_MAX_LENGTH, 'Kitchen monstera')
    ),
    roomId: Schema.optionalKey(Schema.NullOr(RoomId)).annotate({
      description:
        'A room ID from list_rooms to move the plant there, or null to take it out of its room. A Canopy plant goes only in a Canopy room, and your own plant only in one of your rooms.',
    }),
    wateringFrequencyDays: Schema.optionalKey(FrequencyDays).annotate({
      description: 'Days between waterings',
    }),
    fertilizationFrequencyDays: stopsWithNull('fertilizations'),
    mistingFrequencyDays: stopsWithNull('mistings'),
    repottingFrequencyDays: stopsWithNull('repottings'),
  }).check(changesSomething(UpdatePlantChanges)),
}).annotateMerge(hints({ title: 'Change a plant', ...CHANGES }))

const ROOM_NAME_MAX_LENGTH = 50

export const CreateRoom = Tool.make('create_room', {
  description:
    'Creates a room to group plants in. Move a plant into it with update_plant.',
  parameters: Schema.Struct({
    name: trimmedName(ROOM_NAME_MAX_LENGTH, 'Kitchen'),
    outdoor: Schema.optionalKey(Schema.Boolean).annotate({
      description:
        'True for a balcony, a terrace or a garden, so Lily counts the weather. Defaults to false.',
    }),
    canopy: Schema.optionalKey(Schema.Boolean).annotate({
      description:
        "True to create the room in the user's Canopy, for the plants they share. Defaults to false.",
    }),
  }),
}).annotateMerge(hints({ title: 'Create a room', ...ADDS }))

/** A calendar day as `YYYY-MM-DD` that exists, so 2026-02-30 is refused. */
const PickedDay = CareDay.check(
  Schema.makeFilter(
    (day: string) =>
      Option.exists(
        DateTime.make(`${day}T00:00:00.000Z`),
        (instant) => DateTime.formatIsoDateUtc(instant) === day
      ) || 'Pass a day that exists on the calendar'
  )
)

export const SetVacation = Tool.make('set_vacation', {
  description:
    'Sets your vacation from startDate to endDate, or cancels it with cancel: true. Lily sends no care reminders while you are away, and moves the care that falls due to after your return. New dates replace a vacation that has not started yet. Once a vacation has started, only its end can change.',
  parameters: Schema.Struct({
    startDate: Schema.optionalKey(PickedDay).annotate({
      description:
        'First day away, as YYYY-MM-DD. A new vacation starts today or later in your timezone. To move the end of a vacation that has started, pass its start unchanged.',
    }),
    endDate: Schema.optionalKey(PickedDay).annotate({
      description: 'Last day of the vacation, as YYYY-MM-DD',
    }),
    cancel: Schema.optionalKey(Schema.Boolean).annotate({
      description: 'True to cancel your vacation. Leave out the dates.',
    }),
  }).check(
    Schema.makeFilter(
      (params) =>
        (params.cancel === true
          ? params.startDate === undefined && params.endDate === undefined
          : params.startDate !== undefined && params.endDate !== undefined) ||
        'Pass startDate and endDate, or cancel: true without dates'
    )
  ),
}).annotateMerge(hints({ title: 'Set vacation', ...CHANGES }))

const UpdateRemindersChanges = [
  'careReminders',
  'reminderTime',
  'doNotDisturb',
  'doNotDisturbStart',
  'doNotDisturbEnd',
] as const

export const UpdateReminders = Tool.make('update_reminders', {
  description:
    'Changes your care reminder settings: whether Lily sends them, the time of day, and the do not disturb hours. Times are HH:MM in your timezone. Only the fields you pass change.',
  parameters: Schema.Struct({
    careReminders: Schema.optionalKey(Schema.Boolean).annotate({
      description: 'True to get care reminders, false to stop them',
    }),
    reminderTime: Schema.optionalKey(TimeString).annotate({
      description: 'The time of the daily care reminder, e.g. "08:30"',
    }),
    doNotDisturb: Schema.optionalKey(Schema.Boolean).annotate({
      description: 'True to hold notifications during the quiet hours',
    }),
    doNotDisturbStart: Schema.optionalKey(TimeString).annotate({
      description: 'When the quiet hours start, e.g. "22:00"',
    }),
    doNotDisturbEnd: Schema.optionalKey(TimeString).annotate({
      description: 'When the quiet hours end, e.g. "07:00"',
    }),
  }).check(changesSomething(UpdateRemindersChanges)),
}).annotateMerge(hints({ title: 'Change reminders', ...CHANGES }))

export const MarkPlantDead = Tool.make('mark_plant_dead', {
  description:
    'Moves a plant that died to the cemetery with its cause. Lily stops its reminders and keeps its history. The user can revive it in the Lily app.',
  parameters: Schema.Struct({
    plantId: PlantId.annotate({ description: 'The plant ID' }),
    cause: Schema.optionalKey(PlantDeathCause).annotate({
      description: 'Why the plant died. Defaults to unknown.',
    }),
    note: Schema.optionalKey(
      StoredText.check(Schema.isMaxLength(PLANT_DEATH_NOTE_MAX_LENGTH))
    ).annotate({
      description: `A note about what happened, up to ${PLANT_DEATH_NOTE_MAX_LENGTH} characters`,
    }),
  }),
}).annotateMerge(hints({ title: 'Mark a plant as dead', ...DELETES }))

export const UndoCareLog = Tool.make('undo_care_log', {
  description:
    'Deletes a care action logged by mistake. Lily recalculates when the plant next needs that care. Find the care log ID with get_care_history.',
  parameters: Schema.Struct({
    plantId: PlantId.annotate({ description: 'The plant ID' }),
    careLogId: CareLogId.annotate({
      description: 'The care log ID from get_care_history',
    }),
  }),
}).annotateMerge(hints({ title: 'Undo a care log', ...DELETES }))

export const DeletePlant = Tool.make('delete_plant', {
  description:
    'Deletes a plant for good, with its care history, its photos and the chats about it. It cannot be undone. Before you call it, ask the user to confirm, and offer mark_plant_dead instead when the plant died, because that keeps its history and can be undone.',
  parameters: Schema.Struct({
    plantId: PlantId.annotate({ description: 'The plant ID to delete' }),
  }),
}).annotateMerge(hints({ title: 'Delete a plant', ...DELETES }))

/**
 * The parameters ChatGPT fills with a file the user attached in the chat,
 * which `tools/list` names in `_meta["openai/fileParams"]`.
 */
export class FileParams extends Context.Service<
  FileParams,
  ReadonlyArray<string>
>()('@lily/mcp/FileParams') {}

/**
 * A file the user attached, as ChatGPT passes it. Lily reads only
 * `download_url`. `mime_type` and `file_name` are the sender's word, so the
 * file's first bytes decide its type and neither reaches the API or a reply.
 */
const ChatFile = Schema.Struct({
  download_url: storedText('The URL ChatGPT gives to download the file'),
  file_id: storedText("ChatGPT's ID of the file"),
  mime_type: Schema.optionalKey(storedText('The type ChatGPT reports')),
  file_name: Schema.optionalKey(storedText('The name ChatGPT reports')),
})

export const IdentifyPlant = Tool.make('identify_plant', {
  description: `Identifies the plant in a photo the user attached in this chat, with Lily's plant identification, and lists the likely species, most likely first. Pass only a file the user attached here, never a link from elsewhere. Each call uses one of the user's monthly plant identifications. To add the plant, tell the user the most likely species, then call create_plant with species set to the name in backticks, exactly as written. ${PHOTO_AFTER_CREATE}`,
  parameters: Schema.Struct({
    image: ChatFile.annotate({ description: 'The photo of the plant' }),
    language: Schema.optionalKey(LanguageCode).annotate({
      description:
        'The language of the plant names, en or fr, as the user writes. Defaults to en.',
    }),
  }),
})
  .annotateMerge(hints({ title: 'Identify a plant from a photo', ...ADDS }))
  .annotate(FileParams, ['image'])
  .annotate(RequiresFeatures, ['fileLinks'])

export const SetPlantPhoto = Tool.make('set_plant_photo', {
  description:
    "Makes a photo the user attached in this chat the photo of one of their plants, the one Lily shows on the plant's card. It replaces the plant's current photo. Pass only a file the user attached here, never a link from elsewhere. When the user attached a photo of a plant you add, call it after create_plant with the new plant's ID and the same file. It also changes the photo of a plant the user already has.",
  parameters: Schema.Struct({
    plantId: PlantId.annotate({ description: 'The plant ID' }),
    image: ChatFile.annotate({ description: 'The photo of the plant' }),
  }),
})
  .annotateMerge(hints({ title: 'Set the photo of a plant', ...CHANGES }))
  .annotate(FileParams, ['image'])
  .annotate(RequiresFeatures, ['fileLinks'])
