import {
  createInMemoryGCS,
  mockPublicUrl,
} from '@lily/api/__tests__/mocks/gcs.service'
import {
  createMockSqlClient,
  MockTransactionConnection,
} from '@lily/api/__tests__/mocks/sql-client'
import { createMockStoredRefRepository } from '@lily/api/__tests__/mocks/stored-ref.repository'
import { Outbox } from '@lily/api/kernel/outbox'
import { transactQuietly } from '@lily/api/kernel/transact'
import { GCSService } from '@lily/api/services/file/gcs'
import {
  Holder,
  releaseObjects,
  releasing,
  releasingThroughOutbox,
  STORAGE_CONSUMER,
  StorageTopic,
  storageConsumer,
} from '@lily/api/services/helpers/release-objects'
import { failureOf } from '@lily/shared/testing'
import {
  Context,
  Effect,
  Exit,
  Layer,
  Logger,
  Option,
  References,
} from 'effect'
import { describe, expect, it } from 'vitest'

const FERN = '0b7e5a52-3c8f-4d0e-9a51-6f2d1c4b8e90'
const ALEX = '9f8e7d6c-5b4a-4321-8fed-cba987654321'
const PHOTO = `plants/${FERN}/photo.jpg`
const LEAF = `users/${ALEX}/chat/c1/leaf.jpg`

const tooLongToRead = (text: string) =>
  `https://cdn.example/${text}/${'a'.repeat(2100)}.jpg`

const release = (kept: ReadonlyArray<string>) => {
  const gcs = createInMemoryGCS()
  gcs.objects.plant.add(PHOTO)
  gcs.objects.ai.add(LEAF)
  const warnings: { message: unknown; annotations: unknown }[] = []
  const capture = Logger.make(({ logLevel, message, fiber }) => {
    if (logLevel === 'Warn') {
      warnings.push({
        message,
        annotations: fiber.getRef(References.CurrentLogAnnotations),
      })
    }
  })
  return Effect.runPromise(
    releaseObjects({
      scopes: [],
      dropped: [
        { holder: Holder.Plant({ plantId: FERN }), ref: mockPublicUrl(PHOTO) },
        { holder: Holder.Chat({ userId: ALEX }), ref: LEAF },
      ],
      kept,
    }).pipe(Effect.provide([gcs.layer, Logger.layer([capture])]))
  ).then(() => ({
    plant: [...gcs.objects.plant],
    ai: [...gcs.objects.ai],
    warnings,
  }))
}

describe('releaseObjects', () => {
  it('keeps what a reference too long to read may name, and says so', async () => {
    expect(await release([tooLongToRead(FERN)])).toEqual({
      plant: [PHOTO],
      ai: [],
      warnings: [
        {
          message: [
            'Kept released objects that a reference too long to read may name',
          ],
          annotations: { unreadable: 1, objects: [`plant:${PHOTO}`] },
        },
      ],
    })
  })

  it('keeps every object when a reference too long to read holds a disguise', async () => {
    const { plant, ai } = await release([tooLongToRead(`${FERN} pic`)])

    expect({ plant, ai }).toEqual({ plant: [PHOTO], ai: [LEAF] })
  })

  it('deletes what no kept reference names, and warns of nothing', async () => {
    expect(await release([mockPublicUrl(`plants/${FERN}/other.jpg`)])).toEqual({
      plant: [],
      ai: [],
      warnings: [],
    })
  })
})

describe('releasing', () => {
  it('deletes after the commit without the connection the transaction gave back', async () => {
    const gcs = createInMemoryGCS()
    gcs.objects.plant.add(PHOTO)
    const connectionAtDelete: boolean[] = []

    await Effect.runPromise(
      transactQuietly(
        releasing(
          Effect.succeed([
            {
              holder: Holder.Plant({ plantId: FERN }),
              ref: mockPublicUrl(PHOTO),
            },
          ]),
          Effect.void
        )
      ).pipe(
        Effect.updateService(GCSService, (service) => ({
          ...service,
          deleteObjects: (objects) =>
            Effect.serviceOption(MockTransactionConnection).pipe(
              Effect.tap((connection) =>
                Effect.sync(() => {
                  connectionAtDelete.push(Option.isSome(connection))
                })
              ),
              Effect.andThen(service.deleteObjects(objects))
            ),
        })),
        Effect.provide(
          Layer.mergeAll(
            gcs.layer,
            createMockSqlClient(),
            createMockStoredRefRepository()
          )
        )
      )
    )

    expect({ connectionAtDelete, plant: [...gcs.objects.plant] }).toEqual({
      connectionAtDelete: [false],
      plant: [],
    })
  })
})

describe('releasingThroughOutbox', () => {
  it("records what to delete in the transaction, leaves an object inside a released scope to the scope's delete, and leaves storage alone", async () => {
    const gcs = createInMemoryGCS()
    gcs.objects.plant.add(PHOTO)
    gcs.objects.plant.add(`plants/${FERN}/scan.jpg`)
    gcs.objects.ai.add(LEAF)
    const appended: { topic: string; events: ReadonlyArray<unknown> }[] = []

    await Effect.runPromise(
      transactQuietly(
        releasingThroughOutbox(
          Effect.succeed([
            {
              holder: Holder.Plant({ plantId: FERN }),
              ref: mockPublicUrl(PHOTO),
            },
            { holder: Holder.Chat({ userId: ALEX }), ref: LEAF },
          ]),
          Effect.void,
          [{ _tag: 'Plant', plantId: FERN }]
        )
      ).pipe(
        Effect.provide(
          Layer.mergeAll(
            gcs.layer,
            createMockSqlClient(),
            createMockStoredRefRepository(),
            Layer.succeed(
              Outbox,
              Outbox.of({
                append: (to, events) =>
                  Effect.sync(() => {
                    appended.push({ topic: to.name, events })
                  }),
                wake: Effect.void,
                drain: Effect.succeed(0),
                redrive: () => Effect.succeed(0),
              })
            )
          )
        )
      )
    )

    expect({
      appended,
      plant: [...gcs.objects.plant].sort(),
      ai: [...gcs.objects.ai],
    }).toEqual({
      appended: [
        {
          topic: StorageTopic.name,
          events: [
            {
              _tag: 'ObjectsReleased',
              scopes: [{ _tag: 'Plant', plantId: FERN }],
              objects: [{ bucket: 'ai', key: LEAF }],
            },
          ],
        },
      ],
      plant: [PHOTO, `plants/${FERN}/scan.jpg`],
      ai: [LEAF],
    })
  })
})

describe('storageConsumer', () => {
  const event = {
    _tag: 'ObjectsReleased',
    scopes: [{ _tag: 'Plant', plantId: FERN }],
    objects: [{ bucket: 'ai', key: LEAF }],
  }

  const deliver = (gcs: ReturnType<typeof createInMemoryGCS>) =>
    Effect.runPromiseExit(
      storageConsumer(Context.make(GCSService, gcs.service)).handle(event)
    )

  it('deletes the scope and the objects the event names', async () => {
    const gcs = createInMemoryGCS()
    gcs.objects.plant.add(PHOTO)
    gcs.objects.ai.add(LEAF)

    const exit = await deliver(gcs)

    expect({
      succeeded: Exit.isSuccess(exit),
      plant: [...gcs.objects.plant],
      ai: [...gcs.objects.ai],
    }).toEqual({ succeeded: true, plant: [], ai: [] })
  })

  it('fails the delivery when storage fails, so the relay tries again', async () => {
    const gcs = createInMemoryGCS()
    gcs.objects.plant.add(PHOTO)
    gcs.outage.deletes = true

    const exit = await deliver(gcs)

    expect(failureOf(exit)).toMatchObject({
      _tag: 'ConsumerFailed',
      consumer: STORAGE_CONSUMER,
    })
    expect([...gcs.objects.plant]).toEqual([PHOTO])
  })

  it('succeeds again on a second delivery of the same event', async () => {
    const gcs = createInMemoryGCS()
    gcs.objects.plant.add(PHOTO)

    const first = await deliver(gcs)
    const second = await deliver(gcs)

    expect([Exit.isSuccess(first), Exit.isSuccess(second)]).toEqual([
      true,
      true,
    ])
  })
})
