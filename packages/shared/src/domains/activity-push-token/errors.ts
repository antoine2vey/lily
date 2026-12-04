import { Schema } from 'effect'

export class ActivityNotFoundError extends Schema.TaggedError<
  ActivityNotFoundError,
  { readonly brand: unique symbol }
>()('ActivityNotFoundError', {}, { httpApiStatus: 404 }) {}

export class ActivityStartMismatchError extends Schema.TaggedError<
  ActivityStartMismatchError,
  { readonly brand: unique symbol }
>()('ActivityStartMismatchError', {}, { httpApiStatus: 409 }) {}
