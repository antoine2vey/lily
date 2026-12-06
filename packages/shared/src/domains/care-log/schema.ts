import { Schema } from 'effect'
import { CareDay } from '../care/care-day'
import { CareType } from '../care/types'
import { PaginatedResponse } from '../common/pagination'
import { TypedText } from '../common/string'

export { CareLogNotFoundError } from './errors'

export const CARE_NOTE_MAX_LENGTH = 2000

/** The note a person writes on a care. */
export const CareNote = TypedText(CARE_NOTE_MAX_LENGTH)

export const CareLog = Schema.Struct({
  id: Schema.String,
  type: CareType,
  notes: Schema.optional(Schema.String),
  date: Schema.DateFromString,
  /** The day of the care in the plant's care timezone, as stored. */
  careDay: CareDay,
  photoUrl: Schema.optional(Schema.String),
  plantId: Schema.String,
  createdAt: Schema.DateFromString,
  updatedAt: Schema.DateFromString,
})

export const CareLogCreateRequest = Schema.Struct({
  type: CareType,
  notes: Schema.optional(CareNote),
  date: Schema.optional(Schema.DateFromString),
})

export const CareLogUpdateRequest = Schema.Struct({
  notes: Schema.optional(CareNote),
  date: Schema.optional(Schema.DateFromString),
})

export const CareLogPerformer = Schema.Struct({
  id: Schema.String,
  name: Schema.NullOr(Schema.String),
})

export const CareLogHistoryItem = Schema.Struct({
  ...CareLog.fields,
  performedBy: Schema.NullOr(CareLogPerformer),
})

// Care logs list response - uses standard pagination format
export const CareLogsListResponse = PaginatedResponse(CareLogHistoryItem)
export type CareLogsListResponse = typeof CareLogsListResponse.Type

// Recent activity schema - includes plant info for display
export const RecentActivity = Schema.Struct({
  id: Schema.String,
  type: CareType,
  plantId: Schema.String,
  plantName: Schema.String,
  plantImageUrl: Schema.optional(Schema.String),
  date: Schema.DateFromString,
  /** The day of the care in the plant's care timezone, as stored. */
  careDay: CareDay,
  notes: Schema.optional(Schema.String),
})

export const RecentActivitiesListResponse = Schema.Struct({
  items: Schema.Array(RecentActivity),
})
export type RecentActivitiesListResponse =
  typeof RecentActivitiesListResponse.Type

export type CareLog = typeof CareLog.Type
export type CareLogPerformer = typeof CareLogPerformer.Type
export type CareLogHistoryItem = typeof CareLogHistoryItem.Type
export type CareLogCreateRequest = typeof CareLogCreateRequest.Type
export type CareLogUpdateRequest = typeof CareLogUpdateRequest.Type
export type RecentActivity = typeof RecentActivity.Type
