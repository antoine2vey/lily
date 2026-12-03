import {
  devicePlatformEnum,
  notificationStatusEnum,
  notificationTypeEnum,
} from '@lily/db/schema/enums'
import { plants } from '@lily/db/schema/plants'
import { users } from '@lily/db/schema/users'
import type { NotificationMetadata } from '@lily/shared'
import { relations, sql } from 'drizzle-orm'
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

export const deviceTokens = pgTable('device_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  token: text('token').notNull().unique(),
  platform: devicePlatformEnum('platform').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
})

export const deviceTokensRelations = relations(deviceTokens, ({ one }) => ({
  user: one(users, { fields: [deviceTokens.userId], references: [users.id] }),
}))

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    type: notificationTypeEnum('type').notNull(),
    title: text('title'),
    body: text('body'),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }).notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    isRead: boolean('is_read').notNull().default(false),
    status: notificationStatusEnum('status').notNull().default('pending'),
    queuedAt: timestamp('queued_at', { withTimezone: true }),
    deliveryMessageId: text('delivery_message_id'),
    deliveryClaim: text('delivery_claim'),
    pushStartedAt: timestamp('push_started_at', { withTimezone: true }),
    retryCount: integer('retry_count').notNull().default(0),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    plantId: uuid('plant_id').references(() => plants.id, {
      onDelete: 'cascade',
    }),
    metadata: jsonb('metadata').$type<NotificationMetadata>(),
    params: jsonb('params'),
    occasionDay: date('occasion_day'),
  },
  (table) => [
    index('notifications_user_id_idx').on(table.userId),
    index('notifications_status_scheduled_at_idx').on(
      table.status,
      table.scheduledAt
    ),
    index('notifications_type_created_at_idx').on(table.type, table.createdAt),
    index('notifications_pending_plant_type_idx')
      .on(table.plantId, table.type)
      .where(sql`${table.status} = 'pending'`),
    uniqueIndex('notifications_occasion_unique')
      .on(table.userId, table.plantId, table.type, table.occasionDay)
      .where(sql`${table.occasionDay} IS NOT NULL`),
    uniqueIndex('notifications_daily_tip_day_unique')
      .on(table.userId, table.occasionDay)
      .where(
        sql`${table.type} = 'daily_tip' AND ${table.occasionDay} IS NOT NULL`
      ),
  ]
)

export const notificationsRelations = relations(notifications, ({ one }) => ({
  user: one(users, { fields: [notifications.userId], references: [users.id] }),
  plant: one(plants, {
    fields: [notifications.plantId],
    references: [plants.id],
  }),
}))
