import { mockUsers } from '@lily/api/__tests__/fixtures/users'
import { createMockFileService } from '@lily/api/__tests__/mocks/file.service'
import { createMockFileSystem } from '@lily/api/__tests__/mocks/file-system'
import {
  createInMemoryGCS,
  mockPublicUrl,
} from '@lily/api/__tests__/mocks/gcs.service'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import {
  createMockSqlClient,
  MockSqlClientLive,
} from '@lily/api/__tests__/mocks/sql-client'
import { createMockStoredRefRepository } from '@lily/api/__tests__/mocks/stored-ref.repository'
import { createMockUserRepository } from '@lily/api/__tests__/mocks/user.repository'
import { UserRepository } from '@lily/api/repositories/user.repository'
import { uploadAvatar } from '@lily/api/services/user/endpoints/upload-avatar'
import { Effect, Layer } from 'effect'
import type { PersistedFile } from 'effect/http/Multipart'
import { describe, expect, it } from 'vitest'

describe('uploadAvatar', () => {
  const mockFile = {
    _tag: 'PersistedFile',
    key: 'files',
    name: 'avatar.jpg',
    contentType: 'image/jpeg',
    path: '/tmp/avatar.jpg',
  } as unknown as PersistedFile

  it('deletes the uploaded avatar when the user is gone', async () => {
    const gcs = createInMemoryGCS()
    const layer = Layer.mergeAll(
      createMockUserRepository([...mockUsers]),
      gcs.layer,
      createMockFileService,
      createMockFileSystem(),
      createMockStoredRefRepository(),
      MockSqlClientLive,
      createMockCurrentUser({ id: 'non-existent' })
    )

    const outcome = await Effect.runPromise(
      uploadAvatar([mockFile]).pipe(
        Effect.as('replaced'),
        Effect.catchTag('UserNotFoundError', () => Effect.succeed('gone')),
        Effect.provide(layer)
      )
    )

    expect({ outcome, stored: [...gcs.objects.plant] }).toEqual({
      outcome: 'gone',
      stored: [],
    })
  })

  it('keeps the uploaded avatar when the commit is not acknowledged', async () => {
    const gcs = createInMemoryGCS()
    const layer = Layer.mergeAll(
      createMockUserRepository([...mockUsers]),
      gcs.layer,
      createMockFileService,
      createMockFileSystem(),
      createMockStoredRefRepository(),
      createMockSqlClient({ commitUnanswered: true }),
      createMockCurrentUser({ id: 'user-1' })
    )

    const user = await Effect.runPromise(
      uploadAvatar([mockFile]).pipe(
        Effect.catchTag('SqlError', () => Effect.void),
        Effect.andThen(
          Effect.flatMap(UserRepository, (repo) => repo.findById('user-1'))
        ),
        Effect.provide(layer)
      )
    )

    expect([...gcs.objects.plant].map(mockPublicUrl)).toEqual([user?.image])
  })
})
