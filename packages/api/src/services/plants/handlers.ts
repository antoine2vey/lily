import type { Api } from '@lily/api/api'
import { withinConnectionLimits } from '@lily/api/services/auth/connection-limits'
import { withInfraErrorsAsDefect } from '@lily/api/services/helpers/error-handling'
import { aiIdentify } from '@lily/api/services/plants/endpoints/ai-identify'
import { careMultiplePlants } from '@lily/api/services/plants/endpoints/care-multiple-plants'
import { carePlant } from '@lily/api/services/plants/endpoints/care-plant'
import { correctCareDates } from '@lily/api/services/plants/endpoints/correct-care-dates'
import {
  createPlant,
  PlantCreation,
} from '@lily/api/services/plants/endpoints/create-plant'
import { deletePlant } from '@lily/api/services/plants/endpoints/delete-plant'
import { deletePlantPhoto } from '@lily/api/services/plants/endpoints/delete-plant-photo'
import { detect } from '@lily/api/services/plants/endpoints/detect'
import { findPlantById } from '@lily/api/services/plants/endpoints/find-plant-by-id'
import { findPlants } from '@lily/api/services/plants/endpoints/find-plants'
import { getPlantPhotos } from '@lily/api/services/plants/endpoints/get-plant-photos'
import { markPlantDead } from '@lily/api/services/plants/endpoints/mark-plant-dead'
import {
  mutePlant,
  unmutePlant,
  withMuteState,
} from '@lily/api/services/plants/endpoints/mute-plant'
import { revivePlant } from '@lily/api/services/plants/endpoints/revive-plant'
import { scanCard } from '@lily/api/services/plants/endpoints/scan-card'
import { scanCardMultiple } from '@lily/api/services/plants/endpoints/scan-card-multiple'
import { setPlantImage } from '@lily/api/services/plants/endpoints/set-plant-image'
import { sharePlant } from '@lily/api/services/plants/endpoints/share-plant'
import { sharePlantWithCanopy } from '@lily/api/services/plants/endpoints/share-plant-with-canopy'
import { unsharePlant } from '@lily/api/services/plants/endpoints/unshare-plant'
import { updatePlant } from '@lily/api/services/plants/endpoints/update-plant'
import { uploadPlantPhoto } from '@lily/api/services/plants/endpoints/upload-plant-photo'
import {
  createClaimOf,
  settleClaim,
} from '@lily/api/services/plants/helpers/create-claim'
import { imageWithinGrant } from '@lily/api/services/plants/helpers/image-within-grant'
import { awardRareIdentification } from '@lily/api/services/plants/helpers/rare-identification'
import { withScanPhoto } from '@lily/api/services/plants/helpers/scan-photo'
import {
  withPermittedPlant,
  withPlantAuth,
  withPlantPermit,
  withRecordPermit,
} from '@lily/api/services/plants/helpers/with-plant-access'
import { parsePaginationParams } from '@lily/shared'
import { Effect, Match, Option, pipe } from 'effect'
import { HttpEffect, HttpServerResponse } from 'effect/http'
import { HttpApiBuilder } from 'effect/http-api'

const markReplayed = HttpEffect.appendPreResponseHandler((_, response) =>
  Effect.succeed(
    HttpServerResponse.setHeader(response, 'idempotent-replayed', 'true')
  )
)

export const PlantsApiLive = (api: Api) =>
  HttpApiBuilder.group(api, 'plants', (handlers) =>
    handlers
      .handle('getPlants', ({ query: urlParams }) =>
        findPlants({
          ...parsePaginationParams(urlParams),
          filter: pipe(
            Match.value(urlParams.filter),
            Match.when('needsAttention', () => 'needsAttention' as const),
            Match.when('overdue', () => 'overdue' as const),
            Match.when('dead', () => 'dead' as const),
            Match.orElse(() => 'all' as const)
          ),
          sort: urlParams.sort === 'name' ? 'name' : 'added',
          ...pipe(
            Option.fromNullishOr(urlParams.roomId),
            Option.match({
              onNone: () => ({}),
              onSome: (roomId) => ({ roomId }),
            })
          ),
          includeCaretaking: urlParams.includeCaretaking === 'true',
          includeCanopy: urlParams.includeCanopy === 'true',
        }).pipe(withInfraErrorsAsDefect)
      )
      .handle('createPlant', ({ payload, headers }) => {
        const claim = createClaimOf(payload, headers['idempotency-key'])
        const finish = (plantId: string) =>
          Effect.andThen(
            awardRareIdentification(plantId, payload.imageUrl),
            settleClaim(claim)
          )
        return withinConnectionLimits('createPlant')(payload).pipe(
          Effect.andThen(
            withScanPhoto(payload, (request) => createPlant(request, claim))
          ),
          Effect.tap(
            PlantCreation.$match({
              Created: ({ plant }) => finish(plant.id),
              Resumed: ({ plant }) =>
                Effect.andThen(markReplayed, finish(plant.id)),
              Replayed: () => markReplayed,
            })
          ),
          Effect.map(({ plant }) => plant),
          withInfraErrorsAsDefect
        )
      })
      .handle('detect', ({ payload: { images, locale } }) =>
        detect(images, locale).pipe(withInfraErrorsAsDefect)
      )
      .handle('scanCard', ({ payload: { images, locale } }) =>
        scanCard(images, locale).pipe(withInfraErrorsAsDefect)
      )
      .handle('scanCardMultiple', ({ payload: { images, locale } }) =>
        scanCardMultiple(images, locale).pipe(withInfraErrorsAsDefect)
      )
      .handle('aiIdentify', ({ payload: { images, locale } }) =>
        aiIdentify(images, locale).pipe(withInfraErrorsAsDefect)
      )
      .handle('getPlant', ({ params: { id } }) =>
        withPlantAuth(id, 'view').pipe(
          Effect.flatMap((plant) => findPlantById(plant)),
          Effect.flatMap(withMuteState),
          withInfraErrorsAsDefect
        )
      )
      .handle('updatePlant', ({ params: { id }, payload: { data, image } }) =>
        imageWithinGrant(image).pipe(
          Effect.andThen(withinConnectionLimits('updatePlant')(data)),
          Effect.andThen(withPermittedPlant(id, 'edit')),
          Effect.flatMap(({ plant, permit }) =>
            updatePlant(plant, permit, { ...data, id }, image)
          ),
          withInfraErrorsAsDefect
        )
      )
      .handle('setPlantImage', ({ params: { id }, payload: { image } }) =>
        withPermittedPlant(id, 'edit').pipe(
          Effect.flatMap(({ plant, permit }) =>
            setPlantImage(plant, permit, image)
          ),
          withInfraErrorsAsDefect
        )
      )
      .handle('deletePlant', ({ params: { id } }) =>
        withPermittedPlant(id, 'delete').pipe(
          Effect.flatMap(({ plant, permit }) => deletePlant(plant, permit)),
          withInfraErrorsAsDefect
        )
      )
      .handle('markPlantDead', ({ params: { id }, payload }) =>
        withPermittedPlant(id, 'markDead').pipe(
          Effect.flatMap(({ plant, permit }) =>
            markPlantDead(plant, permit, payload)
          ),
          withInfraErrorsAsDefect
        )
      )
      .handle('revivePlant', ({ params: { id } }) =>
        withPermittedPlant(id, 'revive').pipe(
          Effect.flatMap(({ plant, permit }) => revivePlant(plant, permit)),
          withInfraErrorsAsDefect
        )
      )
      .handle('getPlantPhotos', ({ params: { id }, query: urlParams }) =>
        withPlantAuth(id, 'photo').pipe(
          Effect.andThen(
            getPlantPhotos({
              plantId: id,
              ...parsePaginationParams(urlParams),
            })
          ),
          withInfraErrorsAsDefect
        )
      )
      .handle('uploadPlantPhoto', ({ params: { id }, payload: { files } }) =>
        withPlantAuth(id, 'photo').pipe(
          Effect.andThen(uploadPlantPhoto({ plantId: id, files })),
          withInfraErrorsAsDefect
        )
      )
      .handle('deletePlantPhoto', ({ params: { id, photoId } }) =>
        withRecordPermit(id, 'photo').pipe(
          Effect.flatMap((permit) => deletePlantPhoto(permit, photoId)),
          withInfraErrorsAsDefect
        )
      )
      .handle('carePlant', ({ params: { id }, payload }) =>
        withinConnectionLimits('carePlant')(payload).pipe(
          Effect.andThen(withPlantPermit(id, 'care')),
          Effect.flatMap((permit) => carePlant(permit, payload)),
          withInfraErrorsAsDefect
        )
      )
      .handle('careMultiplePlants', ({ payload }) =>
        careMultiplePlants(payload).pipe(withInfraErrorsAsDefect)
      )
      .handle('correctCareDates', ({ params: { id }, payload }) =>
        withRecordPermit(id, 'care').pipe(
          Effect.flatMap((permit) => correctCareDates(permit, payload)),
          withInfraErrorsAsDefect
        )
      )
      .handle('sharePlant', ({ params: { id } }) =>
        withPlantAuth(id, 'view').pipe(
          Effect.andThen(sharePlant(id)),
          withInfraErrorsAsDefect
        )
      )
      .handle('sharePlantWithCanopy', ({ params: { id }, payload }) =>
        withPlantPermit(id, 'share').pipe(
          Effect.flatMap((permit) => sharePlantWithCanopy(permit, payload)),
          withInfraErrorsAsDefect
        )
      )
      .handle('unsharePlant', ({ params: { id }, payload }) =>
        withPlantPermit(id, 'unshare').pipe(
          Effect.flatMap((permit) => unsharePlant(permit, payload)),
          withInfraErrorsAsDefect
        )
      )
      .handle('mutePlant', ({ params: { id } }) =>
        withPlantPermit(id, 'mute').pipe(
          Effect.flatMap((permit) => mutePlant(permit)),
          withInfraErrorsAsDefect
        )
      )
      .handle('unmutePlant', ({ params: { id } }) =>
        withPlantPermit(id, 'mute').pipe(
          Effect.flatMap((permit) => unmutePlant(permit)),
          withInfraErrorsAsDefect
        )
      )
  )
