import { IdempotencyKey } from '@lily/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Array,
  Effect,
  Equal,
  Option,
  Predicate,
  pipe,
  Random,
  String,
} from 'effect'
import { useRef } from 'react'
import {
  type ApiFailure,
  apiEffectRunner,
  type GetCleanSuccessType,
  type GetRequestParams,
} from '@/utils/client'
import { queryKeys } from '@/utils/query-keys'
import { recordPositiveMoment } from '@/utils/rating-prompt'

type CreatePlantPayload = GetRequestParams<'plants', 'createPlant'>['payload']

interface CreatePlantVariables {
  readonly payload: CreatePlantPayload
}

/** One add-plant intent: every submit of this payload sends this key. */
interface Attempt {
  readonly payload: CreatePlantPayload
  readonly key: IdempotencyKey
}

/** Unique per user for the API's 24 hours is enough: the key is not a secret. */
const mintKey = pipe(
  Effect.all(Array.makeBy(4, () => Random.nextIntBetween(0, 0xffffffff))),
  Effect.map((words) =>
    IdempotencyKey.make(
      Array.join(
        Array.map(words, (word) => String.padStart(8, '0')(word.toString(16))),
        ''
      )
    )
  )
)

export function useCreatePlant() {
  const queryClient = useQueryClient()
  const attempt = useRef(Option.none<Attempt>())

  return useMutation<
    GetCleanSuccessType<'plants', 'createPlant'>,
    ApiFailure,
    CreatePlantVariables
  >({
    mutationFn: ({ payload }) => {
      const { key } = pipe(
        attempt.current,
        Option.filter((prior) => Equal.equals(prior.payload, payload)),
        Option.getOrElse(() => ({ payload, key: Effect.runSync(mintKey) }))
      )
      attempt.current = Option.some({ payload, key })
      return apiEffectRunner('plants', 'createPlant', {
        payload,
        headers: { 'idempotency-key': key },
      })
    },
    onSuccess: () => {
      attempt.current = Option.none()
      queryClient.invalidateQueries({ queryKey: queryKeys.plants.lists() })
      queryClient.invalidateQueries({ queryKey: queryKeys.careTasks.all })
      queryClient.invalidateQueries({ queryKey: queryKeys.careLogs.all })
      Effect.runFork(recordPositiveMoment)
    },
    onError: (error) => {
      if (Predicate.isTagged(error, 'IdempotencyKeyReusedError')) {
        attempt.current = Option.none()
      }
    },
  })
}
