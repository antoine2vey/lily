import { Effect, Schema } from 'effect'
import { OrientationSchema } from '../common/orientation'
import { StoredText } from '../common/string'

export const ROOMS_PER_OWNER_MAX = 100

/**
 * A number Postgres rounds into an `integer` column, inside its range so the
 * write cannot fail with a 500.
 */
const IntegerColumn = Schema.Finite.check(
  Schema.isBetween(
    { minimum: -2_147_483_647, maximum: 2_147_483_646 },
    { message: 'A number here fits a 32-bit integer' }
  )
)

export const Room = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  icon: Schema.String,
  luminosity: Schema.NullOr(Schema.Finite),
  orientation: Schema.NullOr(OrientationSchema),
  isOutdoor: Schema.Boolean,
  order: Schema.Finite,
  userId: Schema.NullOr(Schema.String),
  canopyId: Schema.NullOr(Schema.String),
  createdAt: Schema.DateFromString,
  updatedAt: Schema.DateFromString,
})

export const RoomRef = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  icon: Schema.String,
  luminosity: Schema.NullOr(Schema.Finite),
  orientation: Schema.NullOr(OrientationSchema),
  isOutdoor: Schema.Boolean,
})

export const RoomCreateRequest = Schema.Struct({
  name: StoredText,
  icon: StoredText.pipe(
    Schema.withDecodingDefaultType(Effect.succeed('🏠')),
    Schema.withConstructorDefault(Effect.succeed('🏠'))
  ),
  luminosity: Schema.optional(IntegerColumn),
  orientation: Schema.optional(OrientationSchema),
  isOutdoor: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.succeed(false)),
    Schema.withConstructorDefault(Effect.succeed(false))
  ),
  owner: Schema.optional(Schema.Literals(['me', 'canopy'])),
})

export const RoomUpdateRequest = Schema.Struct({
  name: Schema.optional(StoredText),
  icon: Schema.optional(StoredText),
  order: Schema.optional(IntegerColumn),
  luminosity: Schema.optional(Schema.NullOr(IntegerColumn)),
  orientation: Schema.optional(Schema.NullOr(OrientationSchema)),
  isOutdoor: Schema.optional(Schema.Boolean),
})

export const RoomWithCount = Schema.Struct({
  ...Room.fields,
  plantCount: Schema.Finite,
})

export const RoomListWithCountsResponse = Schema.Array(RoomWithCount)

export type Room = typeof Room.Type
export type RoomRef = typeof RoomRef.Type
export type RoomCreateRequest = typeof RoomCreateRequest.Type
export type RoomUpdateRequest = typeof RoomUpdateRequest.Type
export type RoomWithCount = typeof RoomWithCount.Type
export type RoomListWithCountsResponse = typeof RoomListWithCountsResponse.Type
