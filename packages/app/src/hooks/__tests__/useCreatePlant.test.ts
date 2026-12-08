import { Plant, Rating } from '@lily/shared'
import { act } from '@testing-library/react-native'
import { Schema } from 'effect'
import { mockPlants } from '@/__tests__/fixtures'
import {
  type Reply,
  type SentRequest,
  stubApi,
} from '@/__tests__/utils/fake-api'
import { renderQueryHook } from '@/__tests__/utils/query-helpers'
import { useCreatePlant } from '../useCreatePlant'

const PLANT_ID = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b'

const created: Reply = {
  status: 201,
  body: Schema.encodeSync(Plant)({
    ...mockPlants[0]!,
    id: PLANT_ID,
    name: 'Monstera',
  }),
}

const unavailable: Reply = { status: 503 }

const keyReused: Reply = {
  status: 422,
  body: {
    _tag: 'IdempotencyKeyReusedError',
    message: 'This idempotency key was sent with another request',
  },
}

const monstera = {
  name: 'Monstera',
  wateringFrequencyDays: 7,
  luxNeeded: 2000,
  petToxicityRating: Rating.make(100),
}

/** Answers each create with the next reply, in order. */
const answerCreates = (...replies: ReadonlyArray<Reply>) => {
  const queue = [...replies]
  return stubApi(({ method, path }: SentRequest) =>
    method === 'POST' && path === '/plants' ? queue.shift() : undefined
  )
}

const keysOf = (sent: ReadonlyArray<SentRequest>) =>
  sent
    .filter(({ method }) => method === 'POST')
    .map(({ headers }) => headers['idempotency-key'])

/** Submits the plant and resolves with the error tag it failed with, if any. */
const submit = async (
  create: ReturnType<typeof useCreatePlant>,
  payload: typeof monstera
) => {
  let failure: string | undefined
  await act(() =>
    create.mutateAsync({ payload }).then(
      () => undefined,
      (error: { _tag: string }) => {
        failure = error._tag
      }
    )
  )
  return failure
}

describe('useCreatePlant', () => {
  it('sends one key for a retry of the same plant', async () => {
    const api = answerCreates(unavailable, created)
    const { result } = renderQueryHook(() => useCreatePlant())

    await submit(result.current, monstera)
    await submit(result.current, { ...monstera })

    const [first, second] = keysOf(api.sent)
    expect(first).toMatch(/^[0-9a-f]{32}$/)
    expect(second).toBe(first)
  })

  it('sends one key for a double tap', async () => {
    const api = answerCreates(created, created)
    const { result } = renderQueryHook(() => useCreatePlant())

    await act(() =>
      Promise.all([
        result.current.mutateAsync({ payload: monstera }),
        result.current.mutateAsync({ payload: { ...monstera } }),
      ]).then(() => undefined)
    )

    const [first, second] = keysOf(api.sent)
    expect(first).toBeDefined()
    expect(second).toBe(first)
  })

  it('sends a new key for the next plant after a success', async () => {
    const api = answerCreates(created, created)
    const { result } = renderQueryHook(() => useCreatePlant())

    await submit(result.current, monstera)
    await submit(result.current, monstera)

    const [first, second] = keysOf(api.sent)
    expect(first).toBeDefined()
    expect(second).toBeDefined()
    expect(second).not.toBe(first)
  })

  it('sends a new key once the user edits the plant', async () => {
    const api = answerCreates(unavailable, created)
    const { result } = renderQueryHook(() => useCreatePlant())

    await submit(result.current, monstera)
    await submit(result.current, { ...monstera, name: 'Monstera 2' })

    const [first, second] = keysOf(api.sent)
    expect(first).toBeDefined()
    expect(second).toBeDefined()
    expect(second).not.toBe(first)
  })

  it('drops a key the API refuses as reused', async () => {
    const api = answerCreates(keyReused, created)
    const { result } = renderQueryHook(() => useCreatePlant())

    expect(await submit(result.current, monstera)).toBe(
      'IdempotencyKeyReusedError'
    )
    expect(await submit(result.current, monstera)).toBeUndefined()

    const [first, second] = keysOf(api.sent)
    expect(first).toBeDefined()
    expect(second).toBeDefined()
    expect(second).not.toBe(first)
  })
})
