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
    SaveAnswer,
    SavedAnswer,
    SavedProfile,
    SaveProfile,
} from './profile-api.schemas.js'

/** `motivation.company` → `motivation-company`, then `-2`, `-3`, … while taken. */
export function answerId(questionClass: string, taken: string[]): string {
    const base = questionClass.replace(/[^a-z0-9]+/g, '-').slice(0, 56)
    if (!taken.includes(base)) return base
    for (let n = 2; ; n++) if (!taken.includes(`${base}-${n}`)) return `${base}-${n}`
}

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

    /**
     * An answer into the answers bank (a person kept an answer of a form): it
     * replaces the answer with its id, or is added with a new one; the
     * document is saved as a new version like any other save.
     */
    async saveAnswer(userId: string, input: SaveAnswer): Promise<SavedAnswer> {
        const current = await this.get(userId)
        if (input.baseVersion !== undefined && input.baseVersion !== current.version)
            throw new AppError(
                'CONFLICT',
                `The profile is at version ${current.version}, not ${input.baseVersion}`,
                undefined,
                {
                    extra: {
                        currentVersion: current.version,
                    },
                },
            )
        const answers = current.document.answers
        const id =
            input.id
            ?? answerId(
                input.questionClass,
                answers.map(answer => answer.id),
            )
        const answer = {
            id,
            questionClass: input.questionClass,
            locale: input.locale,
            text: input.text,
            short: input.short ?? '',
            tags: input.tags ?? [],
        }
        const index = answers.findIndex(item => item.id === id)
        const parsed = profileDocumentSchema.safeParse({
            ...current.document,
            answers:
                index >= 0
                    ? answers.map((item, at) => (at === index ? answer : item))
                    : [
                          ...answers,
                          answer,
                      ],
        })
        if (!parsed.success)
            throw new AppError(
                'VALIDATION_FAILED',
                'The answer does not fit the profile',
                parsed.error.issues.map(issue => ({
                    path: issue.path.join('.'),
                    message: issue.message,
                })),
            )
        const saved = await this.save(userId, {
            document: parsed.data,
            baseVersion: current.version,
        })
        return {
            id,
            version: saved.version,
            updatedAt: saved.updatedAt,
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
