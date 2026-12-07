import { IMAGE_TYPES, MAX_FILE_SIZE_BYTES, sniffImageType } from '@lily/shared'
import { Array, Effect, Option, pipe, Schema, String } from 'effect'

export class InvalidImageError extends Schema.TaggedError<
  InvalidImageError,
  { readonly brand: unique symbol }
>()('InvalidImageError', { message: Schema.String }, { httpApiStatus: 400 }) {}

/**
 * Object key and stored content type for an upload, both derived from the
 * bytes: the client's file name and declared type never reach the bucket.
 */
export const planImageUpload = (
  bytes: Uint8Array,
  folder: string
): Effect.Effect<
  { readonly key: string; readonly contentType: string },
  InvalidImageError
> => {
  if (bytes.byteLength > MAX_FILE_SIZE_BYTES) {
    return Effect.fail(
      new InvalidImageError({ message: 'Image is larger than 10 MB' })
    )
  }
  return Option.match(sniffImageType(bytes), {
    onNone: () =>
      Effect.fail(
        new InvalidImageError({
          message: 'Only JPEG, PNG and WebP images are accepted',
        })
      ),
    onSome: (type) =>
      Effect.succeed({
        key: `${folder}/${crypto.randomUUID()}.${type.extension}`,
        contentType: type.contentType,
      }),
  })
}

const PLANNED_NAME =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(\w+)$/

/** Whether `key` is one that `planImageUpload` makes in `folder`. */
export const isPlannedKey = (folder: string, key: string): boolean =>
  String.startsWith(`${folder}/`)(key) &&
  pipe(
    String.slice(folder.length + 1)(key),
    String.match(PLANNED_NAME),
    Option.exists(([, extension]) =>
      Array.some(IMAGE_TYPES, (type) => type.extension === extension)
    )
  )
