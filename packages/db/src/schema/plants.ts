import { canopies } from '@lily/db/schema/canopy'
import { plantCareSchedules } from '@lily/db/schema/care-schedules'
import { delegationPlants } from '@lily/db/schema/delegation'
import { diagnoses } from '@lily/db/schema/diagnoses'
import { plantDeathCauseEnum, plantHealthEnum } from '@lily/db/schema/enums'
import { notifications } from '@lily/db/schema/notifications'
import { careLogs, plantPhotos } from '@lily/db/schema/plant-history'
import { rating, ratingRange } from '@lily/db/schema/rating'
import { rooms } from '@lily/db/schema/rooms'
import { storedRef } from '@lily/db/schema/stored-ref'
import { users } from '@lily/db/schema/users'
import { relations, sql } from 'drizzle-orm'
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import { Array } from 'effect'

export const plants = pgTable(
  'plants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    description: text('description'),
    imageUrl: storedRef('image_url'),
    category: text('category'),
    dateAdded: timestamp('date_added', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    humidityRating: rating('humidity_rating'),
    lightingRating: rating('lighting_rating'),
    petToxicityRating: rating('pet_toxicity_rating'),
    wateringRating: rating('watering_rating'),
    health: plantHealthEnum('health').notNull().default('HEALTHY'),
    remindersEnabled: boolean('reminders_enabled').notNull().default(true),
    isFavorite: boolean('is_favorite').notNull().default(false),
    userId: uuid('user_id').references(() => users.id, {
      onDelete: 'cascade',
    }),
    canopyId: uuid('canopy_id').references(() => canopies.id, {
      onDelete: 'restrict',
    }),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    potWidthCm: doublePrecision('pot_width_cm'),
    potHeightCm: doublePrecision('pot_height_cm'),
    roomId: uuid('room_id').references(() => rooms.id, {
      onDelete: 'set null',
    }),
    // A dead plant stays in the collection (history, photos, cemetery) but is
    // excluded from every care/notification path. `diedAt === null` is the
    // canonical "living" predicate — see api/repositories/helpers/living-plant.
    diedAt: timestamp('died_at', { withTimezone: true }),
    deathCause: plantDeathCauseEnum('death_cause'),
    deathNote: text('death_note'),
  },
  (table) => [
    index('plants_user_id_idx').on(table.userId),
    index('plants_room_id_idx').on(table.roomId),
    index('plants_user_id_living_idx')
      .on(table.userId)
      .where(sql`${table.diedAt} IS NULL`),
    index('plants_canopy_id_idx').on(table.canopyId),
    index('plants_canopy_id_living_idx')
      .on(table.canopyId)
      .where(sql`${table.diedAt} IS NULL`),
    index('plants_created_by_user_id_idx').on(table.createdByUserId),
    check(
      'plants_one_owner',
      sql`num_nonnulls(${table.userId}, ${table.canopyId}) = 1`
    ),
    ...Array.map(
      [
        table.humidityRating,
        table.lightingRating,
        table.petToxicityRating,
        table.wateringRating,
      ],
      (column) => ratingRange('plants', column)
    ),
  ]
)

export const plantsRelations = relations(plants, ({ one, many }) => ({
  user: one(users, { fields: [plants.userId], references: [users.id] }),
  canopy: one(canopies, {
    fields: [plants.canopyId],
    references: [canopies.id],
  }),
  room: one(rooms, { fields: [plants.roomId], references: [rooms.id] }),
  notifications: many(notifications),
  careLogs: many(careLogs),
  photos: many(plantPhotos),
  diagnoses: many(diagnoses),
  delegations: many(delegationPlants),
  careSchedules: many(plantCareSchedules),
}))

// The ratings 0090 backfilled with their old values, so the backfill can be
// undone (#329).
export const plantRatingBackfill = pgTable(
  'plant_rating_backfill',
  {
    plantId: uuid('plant_id')
      .notNull()
      .references(() => plants.id, { onDelete: 'cascade' }),
    rating: text('rating', { enum: ['humidity', 'watering'] }).notNull(),
    oldValue: integer('old_value').notNull(),
    newValue: integer('new_value').notNull(),
    backfilledAt: timestamp('backfilled_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.plantId, table.rating] })]
)

// One row per Idempotency-Key a user sent with a plant create, for 24 hours.
export const plantCreateKeys = pgTable(
  'plant_create_keys',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    requestHash: text('request_hash').notNull(),
    plantId: uuid('plant_id')
      .notNull()
      .references(() => plants.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    settledAt: timestamp('settled_at', { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.key] }),
    index('plant_create_keys_plant_id_idx').on(table.plantId),
  ]
)
