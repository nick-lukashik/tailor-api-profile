import { Inject, Injectable } from '@nestjs/common'
import { and, desc, eq, sql } from 'drizzle-orm'
import { DB } from '../common/database/database.js'
import { profileSnapshots, profiles } from '../db/schema.js'
import type { Db, ProfileRow, ProfileSnapshotRow, Tx } from '../db/types.js'
import type { ProfileDocument } from './profile.schemas.js'

type Saved = Pick<ProfileRow, 'version' | 'updatedAt'>

/** SQL of the profile module. */
@Injectable()
export class ProfileRepository {
    constructor(@Inject(DB) private readonly db: Db) {}

    async find(userId: string): Promise<ProfileRow | undefined> {
        const [row] = await this.db.select().from(profiles).where(eq(profiles.userId, userId)).limit(1)
        return row
    }

    /** The current version, 0 without a profile. */
    async currentVersion(tx: Tx, userId: string): Promise<number> {
        const [row] = await tx
            .select({
                version: profiles.version,
            })
            .from(profiles)
            .where(eq(profiles.userId, userId))
            .limit(1)
        return row?.version ?? 0
    }

    /**
     * The whole document in place of the stored one, as version + 1 (1 for
     * the first), and its snapshot. Each statement locks or creates the row,
     * so saves at once get versions one after another. With `baseVersion` the
     * save happens only on top of that version (0: only as the first one);
     * otherwise nothing is written and the result is undefined.
     */
    async save(
        tx: Tx,
        userId: string,
        document: ProfileDocument,
        sha256: string,
        baseVersion?: number,
    ): Promise<Saved | undefined> {
        const returning = {
            version: profiles.version,
            updatedAt: profiles.updatedAt,
        }
        const first = {
            userId,
            version: 1,
            document,
            sha256,
        }
        const next = {
            document,
            sha256,
            version: sql`${profiles.version} + 1`,
            updatedAt: sql`now()`,
        }
        let row: Saved | undefined
        if (baseVersion === undefined) {
            ;[row] = await tx
                .insert(profiles)
                .values(first)
                .onConflictDoUpdate({
                    target: profiles.userId,
                    set: next,
                })
                .returning(returning)
        } else if (baseVersion === 0) {
            ;[row] = await tx.insert(profiles).values(first).onConflictDoNothing().returning(returning)
        } else {
            ;[row] = await tx
                .update(profiles)
                .set(next)
                .where(and(eq(profiles.userId, userId), eq(profiles.version, baseVersion)))
                .returning(returning)
        }
        if (!row) return undefined
        await tx.insert(profileSnapshots).values({
            userId,
            version: row.version,
            document,
            sha256,
            createdAt: row.updatedAt,
        })
        return row
    }

    /** Newest first, without the documents. */
    versions(userId: string, limit: number) {
        return this.db
            .select({
                version: profileSnapshots.version,
                sha256: profileSnapshots.sha256,
                createdAt: profileSnapshots.createdAt,
            })
            .from(profileSnapshots)
            .where(eq(profileSnapshots.userId, userId))
            .orderBy(desc(profileSnapshots.version))
            .limit(limit)
    }

    async findVersion(userId: string, version: number): Promise<ProfileSnapshotRow | undefined> {
        const [row] = await this.db
            .select()
            .from(profileSnapshots)
            .where(and(eq(profileSnapshots.userId, userId), eq(profileSnapshots.version, version)))
            .limit(1)
        return row
    }
}
