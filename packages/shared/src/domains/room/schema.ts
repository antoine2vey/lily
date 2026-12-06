import { Effect, Schema } from 'effect'
import { OrientationSchema } from '../common/orientation'
import { TypedName } from '../common/string'

export const ROOM_NAME_MAX_LENGTH = 100
export const ROOM_ICON_MAX_LENGTH = 16
export const ROOMS_PER_OWNER_MAX = 100

const RoomName = TypedName(ROOM_NAME_MAX_LENGTH)

/** One emoji, which may join several code points, so up to 16 UTF-16 units. */
const RoomIcon = Schema.String.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(ROOM_ICON_MAX_LENGTH)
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
  name: RoomName,
  icon: RoomIcon.pipe(
    Schema.withDecodingDefaultType(Effect.succeed('🏠')),
    Schema.withConstructorDefault(Effect.succeed('🏠'))
  ),
  luminosity: Schema.optional(Schema.Finite),
  orientation: Schema.optional(OrientationSchema),
  isOutdoor: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.succeed(false)),
    Schema.withConstructorDefault(Effect.succeed(false))
  ),
  owner: Schema.optional(Schema.Literals(['me', 'canopy'])),
})

export const RoomUpdateRequest = Schema.Struct({
  name: Schema.optional(RoomName),
  icon: Schema.optional(RoomIcon),
  order: Schema.optional(Schema.Finite),
  luminosity: Schema.optional(Schema.NullOr(Schema.Finite)),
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
