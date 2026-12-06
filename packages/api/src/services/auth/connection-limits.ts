import type { StartsFrom } from '@lily/api/contexts/absence'
import { CurrentGrant, Grant } from '@lily/api/services/auth/middleware.types'
import { ConnectionLimitError } from '@lily/shared'
import { CARE_INTERVAL_MAX_DAYS } from '@lily/shared/plant'
import {
  Array,
  Effect,
  String as EffectString,
  Schema,
  SchemaIssue,
} from 'effect'

/*
 * Product limits that bind a connected client's writes and never the app's.
 * Deployed app versions send whole plant documents, AI intervals with
 * fractions, a "today" from the device zone, and rows older than any limit
 * here, so the app keeps the request schemas alone, which hold only what the
 * database needs. Each field below is one rule, and a connection that breaks
 * one is refused with a `ConnectionLimitError` naming the field and the limit.
 */

export const PLANT_NAME_MAX_LENGTH = 200
export const PLANT_DESCRIPTION_MAX_LENGTH = 5000
export const PLANT_CATEGORY_MAX_LENGTH = 100
export const POT_SIZE_MAX_CM = 1000
export const ROOM_NAME_MAX_LENGTH = 100
export const ROOM_ICON_MAX_LENGTH = 16
export const CARE_NOTE_MAX_LENGTH = 2000

const name = (what: string, maxLength: number) => {
  const message = `A ${what} has 1 to ${maxLength} characters, not only spaces`
  return Schema.String.check(
    Schema.makeFilter(
      (text: string) =>
        EffectString.isNonEmpty(EffectString.trim(text)) || message
    ),
    Schema.isMaxLength(maxLength, { message })
  )
}

const text = (what: string, maxLength: number) =>
  Schema.String.check(
    Schema.isMaxLength(maxLength, {
      message: `A ${what} has at most ${maxLength} characters`,
    })
  )

const intervalFrom = (minimum: 0 | 1, message: string) =>
  Schema.Number.check(
    Schema.isInt({ message }),
    Schema.isBetween({ minimum, maximum: CARE_INTERVAL_MAX_DAYS }, { message })
  )

const Interval = intervalFrom(
  1,
  `A care interval is a whole number of days from 1 to ${CARE_INTERVAL_MAX_DAYS}`
)

/** On a new plant, 0 has always meant no schedule of that type. */
const IntervalOrNone = intervalFrom(
  0,
  `A care interval is a whole number of days from 1 to ${CARE_INTERVAL_MAX_DAYS}, or 0 for none`
)

const PotSize = Schema.Finite.check(
  Schema.isBetween(
    { minimum: 0, maximum: POT_SIZE_MAX_CM },
    { message: `A pot size is from 0 to ${POT_SIZE_MAX_CM} cm` }
  )
)

const PlantName = name('plant name', PLANT_NAME_MAX_LENGTH)
const PlantDescription = text('plant description', PLANT_DESCRIPTION_MAX_LENGTH)
const PlantCategory = text('plant category', PLANT_CATEGORY_MAX_LENGTH)
const CareNote = text('care note', CARE_NOTE_MAX_LENGTH)
const ROOM_ICON_RANGE = `A room icon is one emoji, 1 to ${ROOM_ICON_MAX_LENGTH} UTF-16 units`

const LIMITS = {
  createPlant: Schema.Struct({
    name: PlantName,
    description: Schema.optional(PlantDescription),
    category: Schema.optional(PlantCategory),
    wateringFrequencyDays: Interval,
    fertilizationFrequencyDays: Schema.optional(IntervalOrNone),
    mistingFrequencyDays: Schema.optional(IntervalOrNone),
    repottingFrequencyDays: Schema.optional(IntervalOrNone),
    potWidthCm: Schema.optional(Schema.NullOr(PotSize)),
    potHeightCm: Schema.optional(Schema.NullOr(PotSize)),
  }),
  updatePlant: Schema.Struct({
    name: Schema.optional(PlantName),
    description: Schema.optional(PlantDescription),
    category: Schema.optional(PlantCategory),
    wateringFrequencyDays: Schema.optional(Interval),
    fertilizationFrequencyDays: Schema.optional(Schema.NullOr(Interval)),
    mistingFrequencyDays: Schema.optional(Schema.NullOr(Interval)),
    repottingFrequencyDays: Schema.optional(Schema.NullOr(Interval)),
    potWidthCm: Schema.optional(Schema.NullOr(PotSize)),
    potHeightCm: Schema.optional(Schema.NullOr(PotSize)),
  }),
  carePlant: Schema.Struct({
    notes: Schema.optional(CareNote),
  }),
  createRoom: Schema.Struct({
    name: name('room name', ROOM_NAME_MAX_LENGTH),
    icon: Schema.String.check(
      Schema.isNonEmpty({ message: ROOM_ICON_RANGE }),
      Schema.isMaxLength(ROOM_ICON_MAX_LENGTH, { message: ROOM_ICON_RANGE })
    ),
  }),
}

type Limited = typeof LIMITS

const formatIssue = SchemaIssue.makeFormatterStandardSchemaV1()

/** The first rule the request breaks, as `field: limit`. */
const firstBroken = (issue: SchemaIssue.Issue): string => {
  const [first] = formatIssue(issue).issues
  return first === undefined
    ? 'The request is outside what a connected client may send'
    : `${Array.join(Array.map(first.path ?? [], String), '.')}: ${first.message}`
}

/**
 * The request, once it keeps every product limit of `endpoint`. The app is
 * never checked. A connection's request that breaks a limit is refused
 * before anything is read or written.
 */
export const withinConnectionLimits =
  <Endpoint extends keyof Limited>(endpoint: Endpoint) =>
  <Request extends Limited[Endpoint]['Encoded']>(
    request: Request
  ): Effect.Effect<Request, ConnectionLimitError, CurrentGrant> =>
    Effect.flatMap(CurrentGrant, (grant) =>
      Grant.$match(grant, {
        App: () => Effect.succeed(request),
        Connection: () =>
          Schema.decodeEffect(LIMITS[endpoint])(request).pipe(
            Effect.as(request),
            Effect.mapError(
              ({ issue }) =>
                new ConnectionLimitError({ message: firstBroken(issue) })
            )
          ),
      })
    )

/**
 * The first day a new vacation may start. A connection starts one today or
 * later in the account's zone. The app may pick an earlier day, since its
 * "today" comes from the device zone, which can be a day behind the account.
 */
export const vacationStartsFrom: Effect.Effect<
  StartsFrom,
  never,
  CurrentGrant
> = Effect.map(CurrentGrant, (grant) =>
  Grant.$match(grant, {
    App: (): StartsFrom => 'AnyDay',
    Connection: (): StartsFrom => 'Today',
  })
)
