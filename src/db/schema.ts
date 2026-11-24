import { sql } from 'drizzle-orm'
import { check, foreignKey, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import type { ProfileDocument } from '../profile/profile.schemas.js'

/** Millisecond precision, so an ISO string from JSON round-trips exactly. */
const at = (name: string) =>
    timestamp(name, {
        withTimezone: true,
        precision: 3,
    })

/**
 * The current profile of a person: one row per person, keyed by the subject
 * of their access token. Written whole by PUT /profile, which bumps `version`.
 */
export const profiles = pgTable(
    'profiles',
    {
        userId: uuid('user_id').primaryKey(),
        version: integer('version').notNull(),
        document: jsonb('document').$type<ProfileDocument>().notNull(),
        /** SHA-256 of the document as canonical JSON (sorted keys), hex. */
        sha256: text('sha256').notNull(),
        updatedAt: at('updated_at').notNull().defaultNow(),
    },
    t => [
        check('profiles_version', sql`${t.version} >= 1`),
        check('profiles_sha256', sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    ],
)

/**
 * Every saved version of a profile, whole and never changed: what was built
 * from version N can always be traced to the document it was built from.
 */
export const profileSnapshots = pgTable(
    'profile_snapshots',
    {
        userId: uuid('user_id').notNull(),
        version: integer('version').notNull(),
        document: jsonb('document').$type<ProfileDocument>().notNull(),
        sha256: text('sha256').notNull(),
        createdAt: at('created_at').notNull().defaultNow(),
    },
    t => [
        // Also the index of "newest versions of a person".
        primaryKey({
            name: 'profile_snapshots_pkey',
            columns: [
                t.userId,
                t.version,
            ],
        }),
        foreignKey({
            name: 'profile_snapshots_user_id_fkey',
            columns: [
                t.userId,
            ],
            foreignColumns: [
                profiles.userId,
            ],
        }).onDelete('cascade'),
        check('profile_snapshots_version', sql`${t.version} >= 1`),
        check('profile_snapshots_sha256', sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    ],
)
