import { clientFor } from '@lily/mcp/api-access'
import type { FileDownloadError, ImageDownload } from '@lily/mcp/file-download'
import { FrequencyDays } from '@lily/mcp/tools/definitions'
import { escapeInlineMarkdown, inlineCode } from '@lily/mcp/tools/markdown'
import type { AIIdentifyResponse, LanguageCode } from '@lily/shared'
import { Array, Effect, Option, pipe, Schema, String } from 'effect'

export class IdentifyPlantRefusedError extends Schema.TaggedError<
  IdentifyPlantRefusedError,
  { readonly brand: unique symbol }
>()('IdentifyPlantRefusedError', { message: Schema.String }) {}

const YOURSELF =
  'You can identify the plant yourself from the photo and pass its species to create_plant.'

const NOT_DOWNLOADED = 'Lily could not download the photo'

// A private address reads as an unreachable host, so the text cannot tell
// one from the other.
const DOWNLOAD_REFUSED: Record<FileDownloadError['reason'], string> = {
  url: 'Lily downloads a photo only from the https link of a file attached in this chat',
  host: "Lily does not download files from this link's host",
  address: NOT_DOWNLOADED,
  unreachable: NOT_DOWNLOADED,
  status: NOT_DOWNLOADED,
  timeout: NOT_DOWNLOADED,
  redirect: 'The photo link redirects, and Lily follows no redirect',
  too_large: 'The photo is larger than 10 MB',
  not_image: 'The file is not a JPEG, PNG or WebP image',
}

const downloadRefused = ({ reason }: FileDownloadError) =>
  new IdentifyPlantRefusedError({
    message: `${DOWNLOAD_REFUSED[reason]}, so it identified nothing and used none of your monthly identifications. ${YOURSELF}`,
  })

const MAX_CANDIDATES = 5

const percent = (confidence: number) => `${Math.round(confidence * 100)}%`

interface Candidate {
  readonly name: string
  readonly confidence: number
}

const named = (
  name: string | null,
  confidence: number
): ReadonlyArray<Candidate> =>
  pipe(
    Option.fromNullishOr(name),
    Option.map(String.trim),
    Option.filter(String.isNonEmpty),
    Option.map((trimmed) => ({ name: trimmed, confidence })),
    Option.toArray
  )

const candidatesOf = (result: AIIdentifyResponse) =>
  pipe(
    [
      ...named(result.name, result.confidence),
      ...Array.flatMap(result.alternatives, ({ name, confidence }) =>
        named(name, confidence)
      ),
    ],
    Array.dedupeWith((a, b) => a.name === b.name),
    Array.take(MAX_CANDIDATES)
  )

const isFrequency = Schema.is(FrequencyDays)

const resultLines = (result: AIIdentifyResponse): ReadonlyArray<string> => {
  const candidates = candidatesOf(result)
  if (!Array.isReadonlyArrayNonEmpty(candidates)) {
    return [
      'Lily found no plant it could name in this photo. Ask the user what the plant is.',
    ]
  }
  return [
    'Lily identified the plant in this photo. The likely species, most likely first:',
    ...Array.map(
      candidates,
      ({ name, confidence }) =>
        `- species ${inlineCode(name)}, ${percent(confidence)} sure`
    ),
    ...Option.toArray(
      Option.map(
        Option.fromNullishOr(result.family),
        (family) =>
          `Family of the most likely species: ${escapeInlineMarkdown(family)}.`
      )
    ),
    ...Option.toArray(
      Option.map(
        Option.filter(
          Option.fromNullishOr(result.wateringFrequencyDays),
          isFrequency
        ),
        (days) => `Lily suggests watering it every ${days} days.`
      )
    ),
    'To add the plant, tell the user the most likely species, then call create_plant with species set to the name in backticks, exactly as written.',
  ]
}

/**
 * Downloads the photo with `download`, before any API call, then asks the
 * API to identify it. The API spends one of the month's identifications.
 */
export const identifyPlantEffect = (download: ImageDownload) =>
  Effect.fn('MCP.identifyPlant')(function* (params: {
    readonly image: { readonly download_url: string }
    readonly language?: LanguageCode
  }) {
    const apiClient = yield* clientFor('identify_plant')
    const image = yield* download(params.image.download_url).pipe(
      Effect.catchTag('FileDownloadError', (error) =>
        Effect.andThen(
          Effect.logWarning(`identify_plant download refused=${error.reason}`),
          Effect.fail(downloadRefused(error))
        )
      )
    )
    const result = yield* apiClient
      .identifyPlant(
        {
          bytes: image.bytes,
          contentType: image.type.contentType,
          extension: image.type.extension,
        },
        Option.getOrElse(
          Option.fromNullishOr(params.language),
          (): LanguageCode => 'en'
        )
      )
      .pipe(
        Effect.catchTag('IdentifyLimitError', ({ limit }) =>
          Effect.fail(
            new IdentifyPlantRefusedError({
              message: `You have used the ${limit} plant identifications your plan includes this month, so Lily did not identify this photo. ${YOURSELF}`,
            })
          )
        )
      )
    return { text: Array.join(resultLines(result), '\n') }
  })
