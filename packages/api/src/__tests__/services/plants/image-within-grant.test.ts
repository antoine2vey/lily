import { CurrentGrant, Grant } from '@lily/api/services/auth/middleware.types'
import { imageWithinGrant } from '@lily/api/services/plants/helpers/image-within-grant'
import { failureOf } from '@lily/shared/testing'
import { Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

const CONNECTION = Grant.Connection({ scopes: new Set(['plants:write']) })

const IMAGE = { path: '/tmp/upload.jpg' }

const checked = (grant: Grant, image: typeof IMAGE | undefined) =>
  Effect.runPromiseExit(
    imageWithinGrant(image).pipe(Effect.provideService(CurrentGrant, grant))
  )

describe('imageWithinGrant', () => {
  it('lets the app send a plant picture', async () => {
    expect(await checked(Grant.App(), IMAGE)).toEqual(Exit.void)
  })

  it('lets a connection change a plant without a picture', async () => {
    expect(await checked(CONNECTION, undefined)).toEqual(Exit.void)
  })

  it('refuses a connection that sends a plant picture', async () => {
    const exit = await checked(CONNECTION, IMAGE)

    expect(failureOf(exit)).toMatchObject({
      _tag: 'InsufficientScopeError',
      message: 'A connected client cannot change the picture of a plant',
      required: 'app-only',
    })
  })
})
