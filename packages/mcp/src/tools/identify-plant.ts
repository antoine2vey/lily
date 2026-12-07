import { clientFor } from '@lily/mcp/api-access'
import type { ApiRefusedError } from '@lily/mcp/api-client'
import type { FileDownloadError, ImageDownload } from '@lily/mcp/file-download'
import { FrequencyDays } from '@lily/mcp/tools/definitions'
import { escapeInlineMarkdown, inlineCode } from '@lily/mcp/tools/markdown'
import type {
  AIIdentifyResponse,
  ExternalServiceError,
  LanguageCode,
} from '@lily/shared'
import {
  Array,
  Effect,
  Fiber,
  Number,
  Option,
  pipe,
  Schema,
  String,
} from 'effect'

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

// The API refunds the identification on any failure, a timeout included. A
// retry would download the photo again for the same failure, so the text
// offers the model's own identification instead.
const identifyFailed = (error: ExternalServiceError | ApiRefusedError) =>
  new IdentifyPlantRefusedError({
    message: `${error.statusCode === 403 ? 'Lily refused to identify this photo' : 'Lily could not identify this photo'}, so it used none of your monthly identifications. ${YOURSELF}`,
  })

const MAX_CANDIDATES = 5

const percent = (confidence: number) =>
  `${Math.round(Number.clamp(confidence, { minimum: 0, maximum: 1 }) * 100)}%`

// Format characters, such as zero-width spaces and bidi overrides, and U+0000
// never reach the text: they hide in a code span, and create_plant refuses
// U+0000.
const visible = (text: string) =>
  pipe(text, String.replaceAll(/\p{Cf}/gu, ''), String.replaceAll('\u0000', ''))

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
    Option.map((text) => String.trim(visible(text))),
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
    Array.dedupeWith(
      (a, b) => String.toLowerCase(a.name) === String.toLowerCase(b.name)
    ),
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
          `Family of the most likely species: ${escapeInlineMarkdown(visible(family))}.`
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
 * The download's permit ends once the API has read the photo, before it
 * answers.
 */
export const identifyPlantEffect = (download: ImageDownload) =>
  Effect.fn('MCP.identifyPlant')(function* (params: {
    readonly image: { readonly download_url: string }
    readonly language?: LanguageCode
  }) {
    const apiClient = yield* clientFor('identify_plant')
    const locale = Option.getOrElse(
      Option.fromNullishOr(params.language),
      (): LanguageCode => 'en'
    )
    const answer = yield* download(params.image.download_url, (image) =>
      apiClient.identifyPlant(
        {
          bytes: image.bytes,
          contentType: image.type.contentType,
          extension: image.type.extension,
        },
        locale
      )
    ).pipe(
      Effect.catchTag('FileDownloadError', (error) =>
        Effect.andThen(
          Effect.logWarning(`identify_plant download refused=${error.reason}`),
          Effect.fail(downloadRefused(error))
        )
      )
    )
    const result = yield* Fiber.join(answer).pipe(
      Effect.catchTags({
        IdentifyLimitError: ({ limit }) =>
          Effect.fail(
            new IdentifyPlantRefusedError({
              message: `You have used the ${limit} plant identifications your plan includes this month, so Lily did not identify this photo. ${YOURSELF}`,
            })
          ),
        ExternalServiceError: (error) => Effect.fail(identifyFailed(error)),
        ApiRefusedError: (error) => Effect.fail(identifyFailed(error)),
        IdentifyUnreadableError: () =>
          Effect.fail(
            new IdentifyPlantRefusedError({
              message: `Lily could not read its answer for this photo, and the identification may have counted toward your monthly identifications. ${YOURSELF}`,
            })
          ),
      })
    )
    return { text: Array.join(resultLines(result), '\n') }
  })
