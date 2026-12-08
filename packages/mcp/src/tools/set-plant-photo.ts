import { clientFor } from '@lily/mcp/api-access'
import { downloadRefusal, type ImageDownload } from '@lily/mcp/file-download'
import { escapeInlineMarkdown } from '@lily/mcp/tools/markdown'
import { Effect, Schema } from 'effect'

export class SetPlantPhotoRefusedError extends Schema.TaggedError<
  SetPlantPhotoRefusedError,
  { readonly brand: unique symbol }
>()('SetPlantPhotoRefusedError', { message: Schema.String }) {}

// The endpoint's only 409 is PlantIsDeadError.
const DEAD_STATUS = 409

const IN_CEMETERY =
  'This plant is in the cemetery, so Lily did not change its photo. The user can revive it in the Lily app.'

/**
 * Downloads the photo with `download`, before any API call, then makes it
 * the plant's primary photo, the one its card shows. The download's permit
 * ends when the API's answer arrives or the call fails.
 */
export const setPlantPhotoEffect = (download: ImageDownload) =>
  Effect.fn('MCP.setPlantPhoto')(function* (params: {
    readonly plantId: string
    readonly image: { readonly download_url: string }
  }) {
    const apiClient = yield* clientFor('set_plant_photo')
    const plant = yield* download(params.image.download_url, (image) =>
      apiClient.setPlantImage(params.plantId, {
        bytes: image.bytes,
        contentType: image.type.contentType,
        extension: image.type.extension,
      })
    ).pipe(
      Effect.catchTags({
        FileDownloadError: (error) =>
          Effect.andThen(
            Effect.logWarning(
              `set_plant_photo download refused=${error.reason}`
            ),
            Effect.fail(
              new SetPlantPhotoRefusedError({
                message: `${downloadRefusal(error)}, so the plant's photo did not change.`,
              })
            )
          ),
        ApiRefusedError: (error) =>
          Effect.fail(
            error.statusCode === DEAD_STATUS
              ? new SetPlantPhotoRefusedError({ message: IN_CEMETERY })
              : error
          ),
      })
    )
    return {
      text: `The photo is now the photo of ${escapeInlineMarkdown(plant.name)}, the one Lily shows on its card.`,
    }
  })
