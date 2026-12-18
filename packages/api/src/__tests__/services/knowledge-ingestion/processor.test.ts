import { createTestIngestJob } from '@lily/api/__tests__/fixtures/knowledge'
import { createMockDeadLetterRepository } from '@lily/api/__tests__/mocks/dead-letter.repository'
import { createMockIngestJobRepository } from '@lily/api/__tests__/mocks/ingest-job.repository'
import { createMockRawDocumentRepository } from '@lily/api/__tests__/mocks/raw-document.repository'
import { IngestJobRepository } from '@lily/api/repositories/ingest-job.repository'
import {
  type CreateChunkData,
  RawDocumentRepository,
} from '@lily/api/repositories/raw-document.repository'
import type { RawDocumentInput } from '@lily/api/services/knowledge-ingestion/adapters/types'
import { processIngestJob } from '@lily/api/services/knowledge-ingestion/processor'
import { AdapterError } from '@lily/shared/errors/knowledge'
import type { IngestJob, RawDocument } from '@lily/shared/knowledge'
import { Effect, Layer, Stream } from 'effect'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@lily/api/services/rag/embedding.service', () => ({
  embedTexts: vi.fn(),
}))

vi.mock('@ai-sdk/openai', () => {
  const fn = () => 'mock-model'
  fn.embedding = () => 'mock-model'
  return { openai: fn }
})

vi.mock('ai', () => ({
  embed: vi.fn(),
  embedMany: vi.fn(),
  generateText: vi.fn().mockResolvedValue({
    output: {
      keywords: ['test', 'plant', 'care'],
    },
  }),
  Output: {
    object: vi.fn((opts: unknown) => opts),
  },
}))

vi.mock(
  '@lily/api/services/knowledge-ingestion/adapters',
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import('@lily/api/services/knowledge-ingestion/adapters')
      >()
    return {
      ...original,
      getAdapter: vi.fn(),
    }
  }
)

import { getAdapter } from '@lily/api/services/knowledge-ingestion/adapters'
import { embedTexts } from '@lily/api/services/rag/embedding.service'

const mockedEmbedTexts = vi.mocked(embedTexts)
const mockedGetAdapter = vi.mocked(getAdapter)

const makeLongContent = (length: number) =>
  'This is a sufficiently long paragraph about plant care that covers watering schedules and lighting requirements for healthy plants. '.repeat(
    Math.ceil(length / 130)
  )

const makeTestDoc = (
  overrides: Partial<RawDocumentInput> = {}
): RawDocumentInput => ({
  source: 'reddit',
  sourceUrl: 'https://reddit.com/r/test/1',
  sourceId: `source-${crypto.randomUUID()}`,
  title: 'Test Document',
  content: makeLongContent(500),
  author: 'test_user',
  score: 10,
  ...overrides,
})

const buildLayers = (opts: {
  jobs: IngestJob[]
  documents?: RawDocument[]
  insertedChunks?: CreateChunkData[]
}) => {
  const documents = opts.documents ?? []
  const insertedChunks = opts.insertedChunks ?? []

  return Layer.mergeAll(
    createMockIngestJobRepository({ jobs: opts.jobs }),
    createMockRawDocumentRepository({ documents, insertedChunks }),
    createMockDeadLetterRepository()
  )
}

describe('processIngestJob', () => {
  it('should produce single child with no parent for Reddit post without comments', async () => {
    const doc = makeTestDoc() // source: 'reddit', no comments in metadata
    const job = createTestIngestJob({
      id: 'test-job-reddit-no-comments',
      status: 'in_progress',
    })
    const jobs = [job]
    const insertedChunks: CreateChunkData[] = []

    mockedGetAdapter.mockReturnValueOnce(
      Effect.succeed({
        name: 'reddit',
        fetch: () => Stream.fromIterable([doc]),
      })
    )
    mockedEmbedTexts.mockReturnValue(Effect.succeed([[0.1, 0.2]]))

    await Effect.runPromise(
      processIngestJob(job).pipe(
        Effect.provide(buildLayers({ jobs, insertedChunks }))
      )
    )

    expect(insertedChunks).toHaveLength(1)
    expect(insertedChunks[0]?.parentChunkId).toBeUndefined()
    expect(jobs[0]?.chunksCreated).toBe(1)
  })

  it('records progress after every document, duplicates included, then completes', async () => {
    const existingDoc: RawDocument = {
      id: 'existing-doc',
      source: 'reddit',
      sourceUrl: 'https://reddit.com/existing',
      sourceId: 'already-stored',
      title: 'Existing',
      content: makeLongContent(500),
      author: undefined,
      score: undefined,
      metadata: undefined,
      ingestJobId: 'old-job',
      fetchedAt: new Date(),
    }
    const docs = [
      makeTestDoc(),
      makeTestDoc({ sourceId: 'already-stored' }),
      makeTestDoc(),
    ]
    const job = createTestIngestJob({ id: 'test-job-2', status: 'in_progress' })
    const jobs = [job]
    const progress: { documentsFetched: number; chunksCreated: number }[] = []
    const completed: { documentsFetched: number; chunksCreated: number }[] = []

    const recordingJobs = Layer.effect(
      IngestJobRepository,
      Effect.map(IngestJobRepository, (repo) => ({
        ...repo,
        recordProgress: (id: string, counts: (typeof progress)[number]) =>
          repo
            .recordProgress(id, counts)
            .pipe(Effect.tap(() => Effect.sync(() => progress.push(counts)))),
        complete: (id: string, counts: (typeof completed)[number]) =>
          repo
            .complete(id, counts)
            .pipe(Effect.tap(() => Effect.sync(() => completed.push(counts)))),
      }))
    ).pipe(Layer.provide(createMockIngestJobRepository({ jobs })))

    mockedGetAdapter.mockReturnValueOnce(
      Effect.succeed({
        name: 'reddit',
        fetch: () => Stream.fromIterable(docs),
      })
    )
    mockedEmbedTexts.mockReturnValue(Effect.succeed([[0.1, 0.2]]))

    await Effect.runPromise(
      processIngestJob(job).pipe(
        Effect.provide(
          Layer.mergeAll(
            recordingJobs,
            createMockRawDocumentRepository({ documents: [existingDoc] }),
            createMockDeadLetterRepository()
          )
        )
      )
    )

    expect(progress.map((p) => p.documentsFetched)).toEqual([1, 1, 2])
    expect(completed).toEqual([{ documentsFetched: 2, chunksCreated: 2 }])
    expect(jobs[0]?.status).toBe('completed')
  })

  it('does not count a document another worker inserted first', async () => {
    const doc = makeTestDoc({ sourceId: 'raced' })
    const job = createTestIngestJob({
      id: 'test-job-race',
      status: 'in_progress',
    })
    const jobs = [job]

    // The pre-check misses the row and the insert hits the unique index.
    const racingDocs = Layer.succeed(RawDocumentRepository, {
      findBySourceId: () => Effect.succeed(null),
      createIfNew: () => Effect.succeed(null),
    })

    mockedGetAdapter.mockReturnValueOnce(
      Effect.succeed({
        name: 'reddit',
        fetch: () => Stream.fromIterable([doc]),
      })
    )
    mockedEmbedTexts.mockReturnValue(Effect.succeed([[0.1, 0.2]]))

    await Effect.runPromise(
      processIngestJob(job).pipe(
        Effect.provide(
          Layer.mergeAll(
            createMockIngestJobRepository({ jobs }),
            racingDocs,
            createMockDeadLetterRepository()
          )
        )
      )
    )

    expect(jobs[0]).toMatchObject({
      status: 'completed',
      documentsFetched: 0,
      chunksCreated: 0,
    })
  })

  it('should mark job as failed with error message on adapter failure', async () => {
    const job = createTestIngestJob({
      id: 'test-job-adapter-fail',
      status: 'in_progress',
    })
    const jobs = [job]

    mockedGetAdapter.mockReturnValueOnce(
      Effect.fail(
        new AdapterError({
          message: 'Connection timeout',
          adapter: 'reddit',
        })
      )
    )

    await Effect.runPromise(
      processIngestJob(job).pipe(Effect.provide(buildLayers({ jobs })))
    )

    expect(jobs[0]?.status).toBe('failed')
    expect(jobs[0]?.error).toContain('Connection timeout')
  })

  it('should complete with 0 docs and 0 chunks for empty stream', async () => {
    const job = createTestIngestJob({
      id: 'test-job-empty',
      status: 'in_progress',
    })
    const jobs = [job]
    const insertedChunks: CreateChunkData[] = []

    mockedGetAdapter.mockReturnValueOnce(
      Effect.succeed({
        name: 'reddit',
        fetch: () => Stream.fromIterable([]),
      })
    )

    await Effect.runPromise(
      processIngestJob(job).pipe(
        Effect.provide(buildLayers({ jobs, insertedChunks }))
      )
    )

    expect(jobs[0]?.status).toBe('completed')
    expect(jobs[0]?.documentsFetched).toBe(0)
    expect(jobs[0]?.chunksCreated).toBe(0)
    expect(insertedChunks).toHaveLength(0)
  })

  it('should mark job as failed when stream emits an error', async () => {
    const job = createTestIngestJob({
      id: 'test-job-stream-fail',
      status: 'in_progress',
    })
    const jobs = [job]

    mockedGetAdapter.mockReturnValueOnce(
      Effect.succeed({
        name: 'reddit',
        fetch: () =>
          Stream.fail(
            new AdapterError({
              message: 'Rate limited by Reddit',
              adapter: 'reddit',
            })
          ),
      })
    )

    await Effect.runPromise(
      processIngestJob(job).pipe(Effect.provide(buildLayers({ jobs })))
    )

    expect(jobs[0]?.status).toBe('failed')
    expect(jobs[0]?.error).toContain('Rate limited by Reddit')
  })

  it('should store chunk metadata (source, category) for child chunks', async () => {
    const doc = makeTestDoc({
      content: makeLongContent(500).replace(
        /plant care/g,
        'monstera watering schedule with proper moisture levels'
      ),
    })
    const job = createTestIngestJob({
      id: 'test-job-metadata',
      status: 'in_progress',
    })
    const jobs = [job]
    const insertedChunks: CreateChunkData[] = []

    mockedGetAdapter.mockReturnValueOnce(
      Effect.succeed({
        name: 'reddit',
        fetch: () => Stream.fromIterable([doc]),
      })
    )
    mockedEmbedTexts.mockReturnValue(Effect.succeed([[0.1, 0.2]]))

    await Effect.runPromise(
      processIngestJob(job).pipe(
        Effect.provide(buildLayers({ jobs, insertedChunks }))
      )
    )

    const children = insertedChunks.filter(
      (c) =>
        c.embedding !== undefined ||
        c.parentChunkId !== undefined ||
        c.id === undefined
    )
    if (children.length > 0) {
      const child = children[0]
      expect(child?.source).toBe('reddit')
      expect(child?.category).toBeDefined()
      expect(child?.chunkIndex).toBe(0)
    }
  })

  it('should store keywords in embeddingContent and keep content clean', async () => {
    const doc = makeTestDoc()
    const job = createTestIngestJob({
      id: 'test-job-keywords',
      status: 'in_progress',
    })
    const jobs = [job]
    const insertedChunks: CreateChunkData[] = []

    mockedGetAdapter.mockReturnValueOnce(
      Effect.succeed({
        name: 'reddit',
        fetch: () => Stream.fromIterable([doc]),
      })
    )
    mockedEmbedTexts.mockReturnValue(Effect.succeed([[0.1, 0.2]]))

    await Effect.runPromise(
      processIngestJob(job).pipe(
        Effect.provide(buildLayers({ jobs, insertedChunks }))
      )
    )

    const childChunks = insertedChunks.filter(
      (c) => c.id === undefined || c.parentChunkId !== undefined
    )
    if (childChunks.length > 0) {
      const child = childChunks[0]
      // embeddingContent carries the keyword-enriched text for the vector
      expect(child?.embeddingContent).toContain('keywords:')
      // content is clean — no keyword prefix polluting LLM context
      expect(child?.content).not.toContain('keywords:')
    }
  })
})
