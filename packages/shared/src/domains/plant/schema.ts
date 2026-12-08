import { Effect, Schema, SchemaTransformation } from 'effect'
import { CanopyRef } from '../canopy/schema'
import { CareDay } from '../care/care-day'
import { CareStatus } from '../care/status'
import { CareType } from '../care/types'
import { StoredZoneName } from '../common/date/zone-name'
import { PaginatedResponse } from '../common/pagination'
import { StoredText } from '../common/string'
import { RoomRef } from '../room/schema'

const RATING_RANGE = 'A rating is a whole number from 0 to 100'

export const Rating = Schema.Number.check(
  Schema.isInt({ message: RATING_RANGE }),
  Schema.isBetween({ minimum: 0, maximum: 100 }, { message: RATING_RANGE })
).pipe(Schema.brand('Rating'))
export type Rating = typeof Rating.Type

export const CARE_FREQUENCY_MAX_DAYS = 1_000_000

/**
 * Days between two cares, as any caller may send them. The API truncates the
 * number to whole days, at least one, so a fraction from an AI scan is kept.
 * Past the ceiling the next due day would fall after the year 4700, and far
 * enough past it the database refused the row with a 500.
 */
export const CareFrequencyDays = Schema.Finite.check(
  Schema.isLessThanOrEqualTo(CARE_FREQUENCY_MAX_DAYS, {
    message: `A care interval is at most ${CARE_FREQUENCY_MAX_DAYS} days`,
  })
)

/** A room ID, which the database refused with a 500 when it was not a UUID. */
const RoomIdField = Schema.String.check(
  Schema.isGUID({ message: 'A room ID is a UUID' })
)

/**
 * The `Idempotency-Key` header of a plant create. A repeated create with the
 * same key and body answers the first plant instead of adding another.
 */
export const IdempotencyKey = StoredText.check(
  Schema.isBetweenLength(1, 255)
).pipe(Schema.brand('IdempotencyKey'))
export type IdempotencyKey = typeof IdempotencyKey.Type

export const PET_TOXICITY_RATING = {
  petSafe: Rating.make(0),
  notMarkedSafe: Rating.make(100),
} as const

export const PlantHealthStatus = Schema.Literals([
  'THRIVING',
  'HEALTHY',
  'NEEDS_ATTENTION',
  'SICK',
  'RECOVERING',
])
export type PlantHealthStatus = typeof PlantHealthStatus.Type

export const PlantOwnership = Schema.Literals(['owned', 'caretaking', 'canopy'])
export type PlantOwnership = typeof PlantOwnership.Type

// `dead` lists the cemetery; every other value implies living plants only.
export const PlantFilter = Schema.Literals([
  'needsAttention',
  'overdue',
  'all',
  'dead',
])
export type PlantFilter = typeof PlantFilter.Type

export const PlantDeathCause = Schema.Literals([
  'overwatering',
  'underwatering',
  'pests',
  'disease',
  'light',
  'cold',
  'heat',
  'repotting_shock',
  'unknown',
])
export type PlantDeathCause = typeof PlantDeathCause.Type
export const PLANT_DEATH_CAUSES: ReadonlyArray<PlantDeathCause> =
  PlantDeathCause.literals

export const PLANT_DEATH_NOTE_MAX_LENGTH = 500

/**
 * The longest care interval a connected client may set, for every care type:
 * three years, the repotting interval Lily's AI suggests for slow growers.
 * The AI's output schema has the same bound, so a connection can send back
 * every interval an identify or a card scan stored.
 */
export const CARE_INTERVAL_MAX_DAYS = 1095

export const PlantDeathRequest = Schema.Struct({
  cause: PlantDeathCause,
  note: Schema.optional(
    StoredText.pipe(
      Schema.check(Schema.isMaxLength(PLANT_DEATH_NOTE_MAX_LENGTH))
    )
  ),
})
export type PlantDeathRequest = typeof PlantDeathRequest.Type

export const PlantSort = Schema.Literals(['added', 'name'])
export type PlantSort = typeof PlantSort.Type

export const PlantCareSchedule = Schema.Struct({
  careType: CareType,
  frequencyDays: Schema.Finite,
  lastCareAt: Schema.NullOr(Schema.DateFromString),
  nextCareAt: Schema.NullOr(Schema.DateFromString),
  /** Due day and status on the plant's own care day. Null when unscheduled. */
  dueDay: Schema.NullOr(CareDay),
  status: Schema.NullOr(CareStatus),
})

export type PlantCareSchedule = typeof PlantCareSchedule.Type

export const PlantCareScheduleWithLastCareDay = Schema.Struct({
  ...PlantCareSchedule.fields,
  /** The day of the last care in the plant's care timezone, as stored. Null when never cared for. */
  lastCareDay: Schema.NullOr(CareDay),
})

export type PlantCareScheduleWithLastCareDay =
  typeof PlantCareScheduleWithLastCareDay.Type

export const PlantCreator = Schema.Struct({
  id: Schema.String,
  name: Schema.NullOr(Schema.String),
})
export type PlantCreator = typeof PlantCreator.Type

const plantOwnershipMatchesCanopy = Schema.makeFilter<{
  readonly ownership: PlantOwnership
  readonly canopy?: CanopyRef | undefined
}>(
  (plant) =>
    (plant.ownership === 'canopy') === (plant.canopy !== undefined) ||
    'a canopy plant carries its canopy, and only a canopy plant does',
  { identifier: 'PlantOwnershipMatchesCanopy' }
)

const plantFields = {
  id: Schema.String,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  imageUrl: Schema.NullOr(Schema.String),
  category: Schema.NullOr(Schema.String),
  dateAdded: Schema.DateFromString,
  updatedAt: Schema.DateFromString,
  humidityRating: Rating,
  lightingRating: Rating,
  petToxicityRating: Rating,
  wateringRating: Rating,
  health: PlantHealthStatus,
  remindersEnabled: Schema.Boolean,
  isFavorite: Schema.Boolean,
  userId: Schema.NullOr(Schema.String),
  potWidthCm: Schema.NullOr(Schema.Finite),
  potHeightCm: Schema.NullOr(Schema.Finite),
  roomId: Schema.NullOr(Schema.String),
  room: Schema.NullOr(RoomRef),
  diedAt: Schema.NullOr(Schema.DateFromString),
  deathCause: Schema.NullOr(PlantDeathCause),
  deathNote: Schema.NullOr(Schema.String),
  ownership: PlantOwnership.pipe(
    Schema.withDecodingDefaultType(Effect.succeed('owned' as const)),
    Schema.withConstructorDefault(Effect.succeed('owned' as const))
  ),
  ownerName: Schema.NullOr(Schema.String).pipe(
    Schema.withDecodingDefaultType(Effect.succeed(null)),
    Schema.withConstructorDefault(Effect.succeed(null))
  ),
  canopy: Schema.optionalKey(CanopyRef),
  createdBy: Schema.optionalKey(Schema.NullOr(PlantCreator)),
  schedules: Schema.Array(PlantCareScheduleWithLastCareDay),
  /** Timezone of the plant's care context, and its current care day. */
  careTimezone: StoredZoneName,
  today: CareDay,
}

export const Plant = Schema.Struct(plantFields).check(
  plantOwnershipMatchesCanopy
)

export const PlantUpdateRequest = Schema.Struct({
  name: Schema.optional(StoredText),
  description: Schema.optional(StoredText),
  category: Schema.optional(StoredText),
  wateringFrequencyDays: Schema.optional(CareFrequencyDays),
  fertilizationFrequencyDays: Schema.optional(Schema.NullOr(CareFrequencyDays)),
  mistingFrequencyDays: Schema.optional(Schema.NullOr(CareFrequencyDays)),
  repottingFrequencyDays: Schema.optional(Schema.NullOr(CareFrequencyDays)),
  humidityRating: Schema.optional(Rating),
  lightingRating: Schema.optional(Rating),
  petToxicityRating: Schema.optional(Rating),
  wateringRating: Schema.optional(Rating),
  isFavorite: Schema.optional(Schema.Boolean),
  remindersEnabled: Schema.optional(Schema.Boolean),
  potWidthCm: Schema.optional(Schema.NullOr(Schema.Finite)),
  potHeightCm: Schema.optional(Schema.NullOr(Schema.Finite)),
  roomId: Schema.optional(Schema.NullOr(RoomIdField)),
})

export const EnhancedPlantCreateRequest = Schema.Struct({
  name: StoredText,
  description: Schema.optional(StoredText),
  category: Schema.optional(StoredText),
  imageUrl: Schema.optional(StoredText),
  wateringFrequencyDays: CareFrequencyDays,
  fertilizationFrequencyDays: Schema.optional(CareFrequencyDays),
  mistingFrequencyDays: Schema.optional(CareFrequencyDays),
  repottingFrequencyDays: Schema.optional(CareFrequencyDays),
  luxNeeded: Schema.Finite,
  lightingRating: Schema.optional(Rating),
  humidityRating: Schema.optional(Rating),
  petToxicityRating: Rating,
  wateringRating: Schema.optional(Rating),
  remindersEnabled: Schema.optional(Schema.Boolean),
  potWidthCm: Schema.optional(Schema.NullOr(Schema.Finite)),
  potHeightCm: Schema.optional(Schema.NullOr(Schema.Finite)),
  roomId: Schema.optional(RoomIdField),
  owner: Schema.optional(Schema.Literals(['me', 'canopy'])),
})

// AI identify response (shared by both AI identify and nursery card scan)
export const AIIdentifyResponse = Schema.Struct({
  name: Schema.NullOr(Schema.String),
  family: Schema.NullOr(Schema.String),
  confidence: Schema.Finite,
  alternatives: Schema.Array(
    Schema.Struct({
      name: Schema.NullOr(Schema.String),
      confidence: Schema.Finite,
    })
  ),
  wateringFrequencyDays: Schema.NullOr(Schema.Finite),
  luxNeeded: Schema.NullOr(Schema.Finite),
  humidityRating: Schema.NullOr(Schema.Finite),
  petToxicityRating: Schema.NullOr(Schema.Finite),
  fertilizationFrequencyDays: Schema.NullOr(Schema.Finite),
  mistingFrequencyDays: Schema.NullOr(Schema.Finite),
  repottingFrequencyDays: Schema.NullOr(Schema.Finite),
  category: Schema.NullOr(Schema.String),
  description: Schema.NullOr(Schema.String),
  wateringTips: Schema.NullOr(Schema.String),
  potSizeCm: Schema.NullOr(Schema.Finite),
  potSize: Schema.NullOr(Schema.String),
  isRareHouseplant: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.succeed(false)),
    Schema.withConstructorDefault(Effect.succeed(false))
  ),
  imageUrl: Schema.String,
})

// Unified detect response (extends AIIdentifyResponse with classification)
export const DetectResponse = Schema.Struct({
  ...AIIdentifyResponse.fields,
  detectedType: Schema.Literals(['plant', 'card', 'unknown']),
})

export const PlantPhoto = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  takenAt: Schema.DateFromString,
  plantId: Schema.String,
})

// Plants list response - uses standard pagination format
export const PlantsListResponse = PaginatedResponse(Plant)

// Plant photos list response - uses standard pagination format
export const PlantPhotosListResponse = PaginatedResponse(PlantPhoto)

// Returned by POST /plants/:id/photos so the client can reconcile its optimistic
// placeholder with the persisted photo (real id + CDN url) without a refetch.
export const PlantPhotoUploadResponse = Schema.Struct({
  photos: Schema.Array(PlantPhoto),
})

// Plant detail with photos (for single plant endpoint)
export const PlantDetail = Schema.Struct({
  ...plantFields,
  photos: Schema.Array(PlantPhoto),
  // Set on Canopy plants only: whether the caller muted this plant's reminders.
  muted: Schema.optionalKey(Schema.Boolean),
}).check(plantOwnershipMatchesCanopy)

// Generic care request (for POST /plants/:id/care)
export const PlantCareRequest = Schema.Struct({
  careType: CareType,
  notes: Schema.optional(StoredText),
  date: Schema.optional(Schema.DateFromString),
})

export type PlantCareRequest = typeof PlantCareRequest.Type

/**
 * A plant id from a request path or body, lowercased. Postgres matches a uuid
 * in any case and answers it in lowercase, so every lookup and every not-found
 * error downstream carries the same id the stored row does.
 */
export const PlantIdParam = Schema.String.pipe(
  Schema.decode(SchemaTransformation.toLowerCase())
).check(Schema.isGUID())

// Generic batch care request (for POST /plants/care-multiple)
export const CareMultiplePlantsRequest = Schema.Struct({
  plantIds: Schema.Array(PlantIdParam),
  careType: CareType,
})

export type CareMultiplePlantsRequest = typeof CareMultiplePlantsRequest.Type

export const CareMultiplePlantsResult = Schema.Struct({
  plantId: Schema.String,
  success: Schema.Boolean,
  plant: Schema.optional(Plant),
})

export const CareMultiplePlantsResponse = Schema.Array(CareMultiplePlantsResult)

export type CareMultiplePlantsResult = typeof CareMultiplePlantsResult.Type
export type CareMultiplePlantsResponse = typeof CareMultiplePlantsResponse.Type

export const PlantCorrectCareDatesRequest = Schema.Struct({
  lastWateredAt: Schema.optional(Schema.DateFromString),
  lastFertilizedAt: Schema.optional(Schema.DateFromString),
})

export type PlantCorrectCareDatesRequest =
  typeof PlantCorrectCareDatesRequest.Type
export type Plant = typeof Plant.Type
export type PlantUpdateRequest = typeof PlantUpdateRequest.Type
export type EnhancedPlantCreateRequest = typeof EnhancedPlantCreateRequest.Type
export type AIIdentifyResponse = typeof AIIdentifyResponse.Type
export type PlantPhoto = typeof PlantPhoto.Type
export type PlantsListResponse = typeof PlantsListResponse.Type
export type PlantPhotosListResponse = typeof PlantPhotosListResponse.Type
export type PlantPhotoUploadResponse = typeof PlantPhotoUploadResponse.Type
export type PlantDetail = typeof PlantDetail.Type
export type DetectResponse = typeof DetectResponse.Type
