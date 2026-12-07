import { Array, type Option } from 'effect'

/** An image type Lily accepts, told apart by its first bytes. */
export interface ImageType {
  readonly contentType: string
  readonly extension: string
  readonly matches: (bytes: Uint8Array) => boolean
}

const hasBytesAt = (
  bytes: Uint8Array,
  offset: number,
  expected: ReadonlyArray<number>
) => Array.every(expected, (byte, i) => bytes[offset + i] === byte)

const hasAsciiAt = (bytes: Uint8Array, offset: number, text: string) =>
  hasBytesAt(
    bytes,
    offset,
    Array.map(Array.fromIterable(text), (char) => char.charCodeAt(0))
  )

export const IMAGE_TYPES: ReadonlyArray<ImageType> = [
  {
    contentType: 'image/jpeg',
    extension: 'jpg',
    matches: (bytes) => hasBytesAt(bytes, 0, [0xff, 0xd8, 0xff]),
  },
  {
    contentType: 'image/png',
    extension: 'png',
    matches: (bytes) =>
      hasBytesAt(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  {
    contentType: 'image/webp',
    extension: 'webp',
    matches: (bytes) =>
      hasAsciiAt(bytes, 0, 'RIFF') && hasAsciiAt(bytes, 8, 'WEBP'),
  },
]

/** How many first bytes `sniffImageType` reads: WebP's signature ends at 12. */
export const IMAGE_SIGNATURE_BYTES = 12

export const sniffImageType = (bytes: Uint8Array): Option.Option<ImageType> =>
  Array.findFirst(IMAGE_TYPES, (type) => type.matches(bytes))
