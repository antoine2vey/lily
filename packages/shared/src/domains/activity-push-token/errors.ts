import { Schema } from 'effect'

export class ActivityNotFoundError extends Schema.TaggedError<
  ActivityNotFoundError,
  { readonly brand: unique symbol }
>()('ActivityNotFoundError', {}, { httpApiStatus: 404 }) {}
