import { MagicLinkRepositoryLive } from '@lily/api/repositories/magic-link.repository'
import { RefreshTokenRepositoryLive } from '@lily/api/repositories/refresh-token.repository'
import {
  type CreateUserData,
  UserRepository,
  UserRepositoryLive,
} from '@lily/api/repositories/user.repository'
import { issueServiceToken } from '@lily/api/services/internal/endpoints/issue-service-token'
import { JWTServiceLive } from '@lily/api/services/jwt/service'
import { DrizzleLive } from '@lily/db'
import * as schema from '@lily/db/schema'
import { ZoneName } from '@lily/shared'
import { eq, like, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Array, ConfigProvider, Effect, Layer } from 'effect'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const PREFIX = `service-token-sign-up-${Date.now()}`

const ConfigLive = ConfigProvider.layer(
  ConfigProvider.fromUnknown({
    DATABASE_URL: process.env.DATABASE_URL_TEST,
    JWT_SECRET: 'service-token-sign-up-integration-secret',
  })
)

const ServicesLive = Layer.mergeAll(
  MagicLinkRepositoryLive,
  RefreshTokenRepositoryLive,
  UserRepositoryLive,
  JWTServiceLive
).pipe(Layer.provideMerge(DrizzleLive), Layer.provide(ConfigLive))

describe.skipIf(!process.env.DATABASE_URL_TEST)(
  'An MCP sign-in that creates the account - Integration',
  () => {
    let pool: pg.Pool
    let db: ReturnType<typeof drizzle<typeof schema>>

    const emailFor = (name: string) => `${PREFIX}-${name}@example.com`

    /** A live link for `email`, as POST /internal/magic-link stores it. */
    const linkFor = async (email: string) => {
      const token = crypto.randomUUID()
      await db.insert(schema.magicLinks).values({
        email,
        token,
        expiresAt: new Date(Date.now() + 10 * 60_000),
      })
      return token
    }

    const signIn = (
      magicLinkCode: string,
      request: { timezone?: string; language?: 'en' | 'fr' } = {}
    ) =>
      Effect.runPromise(
        issueServiceToken({ magicLinkCode, ...request }).pipe(
          Effect.provide(ServicesLive)
        )
      )

    const createOrGet = (data: CreateUserData) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const users = yield* UserRepository
          return yield* users.createOrGetByEmail(data)
        }).pipe(Effect.provide(ServicesLive))
      )

    const accountsOf = (email: string) =>
      db
        .select({
          id: schema.users.id,
          emailVerified: schema.users.emailVerified,
          timezone: schema.users.timezone,
          language: schema.users.language,
        })
        .from(schema.users)
        .where(eq(schema.users.email, email))

    beforeAll(() => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL_TEST })
      db = drizzle(pool, { schema })
    })

    afterAll(async () => {
      await db
        .delete(schema.users)
        .where(like(schema.users.email, `${PREFIX}-%`))
      await db.execute(
        sql`DELETE FROM magic_links WHERE email LIKE ${`${PREFIX}-%`}`
      )
      await pool.end()
    })

    it('signs both links of a new email opened at once in to one account', async () => {
      const emails = Array.map(Array.range(1, 5), (n) => emailFor(`race-${n}`))
      const outcomes = await Promise.all(
        Array.map(emails, async (email) => {
          const [first, second] = await Promise.all([
            linkFor(email),
            linkFor(email),
          ])
          return Promise.all([
            signIn(first, { timezone: 'Europe/Paris', language: 'fr' }),
            signIn(second, { timezone: 'Europe/Paris', language: 'fr' }),
          ])
        })
      )

      for (const [index, [a, b]] of outcomes.entries()) {
        const accounts = await accountsOf(emails[index] ?? '')
        expect(accounts).toEqual([
          {
            id: a.user.id,
            emailVerified: true,
            timezone: 'Europe/Paris',
            language: 'fr',
          },
        ])
        expect(b.user.id).toBe(a.user.id)
      }
    })

    it('fills the zone of a new account from the browser', async () => {
      const email = emailFor('new-zone')

      await signIn(await linkFor(email), { timezone: 'Asia/Calcutta' })

      expect(await accountsOf(email)).toMatchObject([
        { timezone: 'Asia/Kolkata', language: 'en' },
      ])
    })

    it('leaves the zone and language of an account that exists', async () => {
      const email = emailFor('existing')
      await db.insert(schema.users).values({
        email,
        emailVerified: true,
        timezone: ZoneName.make('America/New_York'),
        language: 'en',
      })

      await signIn(await linkFor(email), {
        timezone: 'Asia/Tokyo',
        language: 'fr',
      })

      expect(await accountsOf(email)).toMatchObject([
        { timezone: 'America/New_York', language: 'en' },
      ])
    })

    it('keeps the row of an account that exists when another sign-in creates it again', async () => {
      const email = emailFor('conflict')
      const [existing] = await db
        .insert(schema.users)
        .values({
          email,
          emailVerified: false,
          timezone: ZoneName.make('America/New_York'),
          language: 'en',
        })
        .returning()

      const returned = await createOrGet({
        email,
        emailVerified: true,
        timezone: ZoneName.make('Asia/Tokyo'),
        language: 'fr',
      })

      const [stored] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.email, email))
      expect(stored).toEqual(existing)
      expect(returned).toMatchObject({
        id: existing?.id,
        timezone: 'America/New_York',
        language: 'en',
        emailVerified: false,
      })
    })

    it('gives two sign-ins that create one account in different zones and languages the same row', async () => {
      const emails = Array.map(Array.range(1, 5), (n) =>
        emailFor(`race-differ-${n}`)
      )

      const outcomes = await Promise.all(
        Array.map(emails, (email) =>
          Promise.all([
            createOrGet({
              email,
              timezone: ZoneName.make('Europe/Paris'),
              language: 'fr',
            }),
            createOrGet({
              email,
              timezone: ZoneName.make('America/New_York'),
              language: 'en',
            }),
          ])
        )
      )

      for (const [index, [a, b]] of outcomes.entries()) {
        const [stored] = await accountsOf(emails[index] ?? '')
        const fields = (user: typeof a) => ({
          id: user?.id,
          timezone: user?.timezone,
          language: user?.language,
        })
        expect(fields(a)).toEqual(fields(b))
        expect(fields(a)).toEqual({
          id: stored?.id,
          timezone: stored?.timezone,
          language: stored?.language,
        })
      }
    })

    it('verifies an account whose email was not verified', async () => {
      const email = emailFor('unverified')
      await db.insert(schema.users).values({ email, emailVerified: false })

      await signIn(await linkFor(email))

      expect(await accountsOf(email)).toMatchObject([{ emailVerified: true }])
    })
  }
)
