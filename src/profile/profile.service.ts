import { Inject, Injectable } from '@nestjs/common'
import { DB } from '../common/database/database.js'
import { AppError, notFound } from '../common/http/app-error.js'
import type { Db } from '../db/types.js'
import { documentHash } from './canonical-json.js'
import { ProfileRepository } from './profile.repository.js'
import { type ProfileDocument, profileDocumentSchema } from './profile.schemas.js'
import type {
    Profile,
    ProfileVersion,
    ProfileVersionSummary,
    SavedProfile,
    SaveProfile,
} from './profile-api.schemas.js'

/** How many versions `GET /profile/versions` lists. */
export const PROFILE_VERSIONS_LIMIT = 100

/** A version number as it appears in a path: 1 and up, within a Postgres integer. */
const VERSION = /^[1-9]\d{0,8}$/

/**
 * The stored document in today's shape: a field added to the schema since the
 * save gets its default. A document the schema no longer accepts is returned
 * as stored, so it can still be read and fixed.
 */
function upgraded(stored: ProfileDocument): ProfileDocument {
    const parsed = profileDocumentSchema.safeParse(stored)
    return parsed.success ? parsed.data : stored
}

@Injectable()
export class ProfileService {
    constructor(
        @Inject(DB) private readonly db: Db,
        private readonly repository: ProfileRepository,
    ) {}

    async get(userId: string): Promise<Profile> {
        const row = await this.repository.find(userId)
        if (!row) throw notFound('Profile')
        return {
            version: row.version,
            updatedAt: row.updatedAt.toISOString(),
            document: upgraded(row.document),
        }
    }

    /** `document` is already validated whole (the schema on the body). */
    async save(userId: string, { document, baseVersion }: SaveProfile): Promise<SavedProfile> {
        const sha256 = documentHash(document)
        const row = await this.db.transaction(async tx => {
            const saved = await this.repository.save(tx, userId, document, sha256, baseVersion)
            if (saved) return saved
            const currentVersion = await this.repository.currentVersion(tx, userId)
            throw new AppError(
                'CONFLICT',
                currentVersion
                    ? `The profile is at version ${currentVersion}, not ${baseVersion}`
                    : 'There is no profile yet',
                undefined,
                {
                    extra: {
                        currentVersion,
                    },
                },
            )
        })
        return {
            version: row.version,
            sha256,
            updatedAt: row.updatedAt.toISOString(),
        }
    }

    async versions(userId: string): Promise<ProfileVersionSummary[]> {
        const rows = await this.repository.versions(userId, PROFILE_VERSIONS_LIMIT)
        return rows.map(row => ({
            version: row.version,
            sha256: row.sha256,
            createdAt: row.createdAt.toISOString(),
        }))
    }

    /** The document as it was saved. Anything but a version number cannot exist: 404 as well. */
    async version(userId: string, version: string): Promise<ProfileVersion> {
        const row = VERSION.test(version) ? await this.repository.findVersion(userId, Number(version)) : undefined
        if (!row) throw notFound('Profile version')
        return {
            version: row.version,
            createdAt: row.createdAt.toISOString(),
            document: row.document,
        }
    }
}
