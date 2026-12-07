import { IMAGE_SIGNATURE_BYTES, sniffImageType } from '@lily/shared'
import { Option } from 'effect'
import { describe, expect, it } from 'vitest'

const bytes = (...values: number[]) => Uint8Array.from(values)
const ascii = (text: string) => new TextEncoder().encode(text)

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

const typeOf = (input: Uint8Array) =>
  Option.getOrUndefined(
    Option.map(sniffImageType(input), ({ contentType, extension }) => ({
      contentType,
      extension,
    }))
  )

describe('sniffImageType', () => {
  it.each([
    ['JPEG', bytes(0xff, 0xd8, 0xff), 'image/jpeg', 'jpg'],
    ['PNG', bytes(...PNG), 'image/png', 'png'],
    ['WebP', ascii('RIFF\x24\x00\x00\x00WEBP'), 'image/webp', 'webp'],
  ])('names a %s by its signature', (_, input, contentType, extension) => {
    expect(typeOf(input)).toEqual({ contentType, extension })
  })

  it.each([
    ['the first two bytes of a JPEG', bytes(0xff, 0xd8, 0x00)],
    ['the first four bytes of a PNG', bytes(...PNG.slice(0, 4), 0, 0, 0, 0)],
    ['the last byte of a PNG wrong', bytes(...PNG.slice(0, 7), 0x00)],
    ['WEBP without RIFF', ascii('RIFX\x24\x00\x00\x00WEBP')],
    ['a RIFF file that is not WebP', ascii('RIFF\x24\x00\x00\x00WAVE')],
    ['a truncated WebP', ascii('RIFF\x24\x00\x00\x00WEB')],
    ['HTML', ascii('<!doctype html>')],
    ['nothing', bytes()],
  ])('names no type for %s', (_, input) => {
    expect(typeOf(input)).toBeUndefined()
  })

  it('reads no byte past IMAGE_SIGNATURE_BYTES', () => {
    const webp = ascii('RIFF\x24\x00\x00\x00WEBP')

    expect(webp.byteLength).toBe(IMAGE_SIGNATURE_BYTES)
    expect(typeOf(webp)?.extension).toBe('webp')
  })
})
