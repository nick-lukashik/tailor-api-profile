import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { profileSnapshots } from '../src/db/schema.js'
import { documentHash } from '../src/profile/canonical-json.js'
import { DEFAULT_CV_RULES } from '../src/profile/profile.schemas.js'
import { exampleProfile } from './fixtures/profile.js'
import { OWNER, startApp, type TestApp } from './harness.js'

const SECOND = '019a5f00-0000-7000-8000-00000000e005'
const THIRD = '019a5f00-0000-7000-8000-00000000e006'
const LEGACY = '019a5f00-0000-7000-8000-00000000e0a1'
const PATH = '/api/v1/profile'

describe('profile', () => {
    let t: TestApp

    beforeAll(async () => {
        t = await startApp()
    })
    afterAll(async () => {
        await t?.close()
    })

    const save = async (document: unknown, baseVersion?: number, userId = OWNER) =>
        (await t.as(userId)).put(PATH).send({
            document,
            ...(baseVersion === undefined
                ? {}
                : {
                      baseVersion,
                  }),
        })
    const read = async (path = PATH, userId = OWNER) => (await t.as(userId)).get(path)
    const snapshots = (userId: string) =>
        t.db
            .select()
            .from(profileSnapshots)
            .where(eq(profileSnapshots.userId, userId))
            .orderBy(profileSnapshots.version)

    it('is 404 before the first save, with no versions', async () => {
        const res = await read()
        expect(res.status).toBe(404)
        expect(res.body).toEqual({
            code: 'NOT_FOUND',
            message: 'Profile not found',
            requestId: res.headers['x-request-id'],
        })
        const versions = await read(`${PATH}/versions`)
        expect(versions.status).toBe(200)
        expect(versions.body).toEqual([])
    })

    it('saves the whole document as version 1 with a snapshot, and reads it back', async () => {
        const document = exampleProfile()
        const saved = await save(document)
        expect(saved.status).toBe(200)
        expect(saved.body).toEqual({
            version: 1,
            sha256: documentHash(document),
            updatedAt: expect.any(String),
        })
        expect(new Date(saved.body.updatedAt).toISOString()).toBe(saved.body.updatedAt)

        const res = await read()
        expect(res.status).toBe(200)
        expect(res.body).toEqual({
            version: 1,
            updatedAt: saved.body.updatedAt,
            document,
        })

        const [snapshot, ...more] = await snapshots(OWNER)
        expect(more).toEqual([])
        expect(snapshot).toMatchObject({
            version: 1,
            document,
            sha256: saved.body.sha256,
        })
        expect(snapshot?.createdAt.toISOString()).toBe(saved.body.updatedAt)
    })

    it('takes an old document with aiOnly and stores it without the field', async () => {
        const document = exampleProfile()
        const saved = await save(
            {
                ...document,
                employments: document.employments.map(employment => ({
                    ...employment,
                    aiOnly: true,
                })),
                skills: document.skills.map(row => ({
                    ...row,
                    aiOnly: false,
                })),
            },
            undefined,
            LEGACY,
        )
        expect(saved.status).toBe(200)
        expect(saved.body.sha256).toBe(documentHash(document))
        const res = await read(PATH, LEGACY)
        expect(res.body.document).toEqual(document)
    })

    it('bumps the version on every save and keeps every snapshot', async () => {
        const document = exampleProfile()
        document.career.headline = 'Staff Engineer'
        const saved = await save(document)
        expect(saved.body.version).toBe(2)

        const res = await read()
        expect(res.body.version).toBe(2)
        expect(res.body.document.career.headline).toBe('Staff Engineer')
        const all = await snapshots(OWNER)
        expect(all.map(snapshot => snapshot.version)).toEqual([
            1,
            2,
        ])
        expect(all[1]?.sha256).toBe(documentHash(document))
        expect(all[0]?.sha256).not.toBe(all[1]?.sha256)
    })

    it('saves on top of baseVersion when it is the current one', async () => {
        const document = exampleProfile()
        document.career.headline = 'Principal Engineer'
        const saved = await save(document, 2)
        expect(saved.status).toBe(200)
        expect(saved.body.version).toBe(3)
    })

    it('answers 409 with the current version for a stale baseVersion, and saves nothing', async () => {
        const document = exampleProfile()
        document.career.headline = 'Never saved'
        for (const stale of [
            0,
            2,
            4,
        ]) {
            const res = await save(document, stale)
            expect(res.status, String(stale)).toBe(409)
            expect(res.body).toEqual({
                code: 'CONFLICT',
                message: `The profile is at version 3, not ${stale}`,
                currentVersion: 3,
                requestId: res.headers['x-request-id'],
            })
        }
        const res = await read()
        expect(res.body.version).toBe(3)
        expect(res.body.document.career.headline).toBe('Principal Engineer')
        expect(await snapshots(OWNER)).toHaveLength(3)
    })

    it('takes baseVersion 0 only for the first save', async () => {
        const stale = await save({}, 1, THIRD)
        expect(stale.status).toBe(409)
        expect(stale.body).toMatchObject({
            code: 'CONFLICT',
            message: 'There is no profile yet',
            currentVersion: 0,
        })
        expect((await read(PATH, THIRD)).status).toBe(404)

        const first = await save({}, 0, THIRD)
        expect(first.status).toBe(200)
        expect(first.body.version).toBe(1)
        const again = await save({}, 0, THIRD)
        expect(again.status).toBe(409)
        expect(again.body.currentVersion).toBe(1)
    })

    it('lets one of two saves from the same version through', async () => {
        const results = await Promise.all([
            save({}, 1, THIRD),
            save({}, 1, THIRD),
        ])
        expect(results.map(res => res.status).sort()).toEqual([
            200,
            409,
        ])
        expect((await read(PATH, THIRD)).body.version).toBe(2)
    })

    it('lists the versions newest first and returns each as it was saved', async () => {
        const versions = await read(`${PATH}/versions`)
        expect(versions.status).toBe(200)
        expect(versions.body).toEqual(
            [
                3,
                2,
                1,
            ].map(version => ({
                version,
                sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
                createdAt: expect.any(String),
            })),
        )

        const first = await read(`${PATH}/versions/1`)
        expect(first.status).toBe(200)
        expect(first.body).toEqual({
            version: 1,
            createdAt: versions.body[2].createdAt,
            document: exampleProfile(),
        })
        expect(documentHash(first.body.document)).toBe(versions.body[2].sha256)
        expect((await read(`${PATH}/versions/2`)).body.document.career.headline).toBe('Staff Engineer')
    })

    it('answers 404 for a version that is absent, of another person or not a number', async () => {
        for (const version of [
            '4',
            '0',
            '-1',
            '1.5',
            'latest',
            '99999999999999999999',
        ]) {
            const res = await read(`${PATH}/versions/${version}`)
            expect(res.status, version).toBe(404)
            expect(res.body).toMatchObject({
                code: 'NOT_FOUND',
                message: 'Profile version not found',
            })
        }
        // THIRD has versions 1 and 2, the owner's version 3 is not theirs.
        expect((await read(`${PATH}/versions/3`, THIRD)).status).toBe(404)
    })

    it('lists at most 100 versions', async () => {
        const person = '019a5f00-0000-7000-8000-00000000e007'
        for (let index = 0; index < 102; index += 1) expect((await save({}, undefined, person)).status).toBe(200)
        const versions = await read(`${PATH}/versions`, person)
        expect(versions.body).toHaveLength(100)
        expect(versions.body[0].version).toBe(102)
        expect(versions.body[99].version).toBe(3)
    })

    it('refuses an invalid document with every path, and keeps the stored one', async () => {
        const document = exampleProfile()
        const res = await save({
            ...document,
            person: {
                ...document.person,
                email: 'nope',
            },
            settings: {
                maxPages: 9,
            },
            extra: true,
        })
        expect(res.status).toBe(400)
        expect(res.body.code).toBe('VALIDATION_FAILED')
        expect(res.body.details).toEqual(
            expect.arrayContaining([
                {
                    path: 'document.person.email',
                    message: expect.any(String),
                    code: 'invalid_format',
                },
                {
                    path: 'document.settings.maxPages',
                    message: expect.any(String),
                    code: 'too_big',
                },
                {
                    path: 'document',
                    message: expect.stringContaining('extra'),
                    code: 'unrecognized_keys',
                },
            ]),
        )

        const crossCheck = await save({
            ...document,
            cases: [
                {
                    ...document.cases[0],
                    employmentId: 'nowhere',
                },
            ],
        })
        expect(crossCheck.status).toBe(400)
        expect(crossCheck.body.details).toEqual([
            {
                path: 'document.cases.0.employmentId',
                message: 'no employment "nowhere"',
                code: 'unknown_employment',
            },
        ])
        expect((await read()).body.version).toBe(3)
    })

    it('refuses a body that is not { document, baseVersion? }', async () => {
        const as = await t.as()
        for (const [body, path] of [
            [
                {},
                'document',
            ],
            [
                // The bare document, as the service before this one took it.
                exampleProfile(),
                'document',
            ],
            [
                {
                    document: {},
                    baseVersion: -1,
                },
                'baseVersion',
            ],
            [
                {
                    document: {},
                    baseVersion: '3',
                },
                'baseVersion',
            ],
            [
                {
                    document: {},
                    baseVesion: 3,
                },
                '',
            ],
        ] as const) {
            const res = await as.put(PATH).send(body)
            expect(res.status, path).toBe(400)
            expect(res.body.details.map((detail: { path: string }) => detail.path)).toContain(path)
        }
        expect((await as.put(PATH).send([])).status).toBe(400)
        expect((await read()).body.version).toBe(3)
    })

    it("is each person's own: {} starts an empty profile with every default", async () => {
        expect((await read(PATH, SECOND)).status).toBe(404)
        const saved = await save({}, undefined, SECOND)
        expect(saved.body.version).toBe(1)
        const res = await read(PATH, SECOND)
        expect(res.body.document).toMatchObject({
            person: {
                names: [],
            },
            cases: [],
            settings: {
                maxPages: 2,
            },
            baseCv: {
                employments: [],
            },
            cvRules: DEFAULT_CV_RULES,
        })
        expect(saved.body.sha256).toBe(documentHash(res.body.document))
        expect((await read()).body.document.person.names).toHaveLength(2)
    })

    it('gives two saves at once without baseVersion two versions', async () => {
        const results = await Promise.all([
            save({}, undefined, SECOND),
            save({}, undefined, SECOND),
        ])
        expect(results.map(res => res.status)).toEqual([
            200,
            200,
        ])
        expect(results.map(res => res.body.version).sort()).toEqual([
            2,
            3,
        ])
    })

    it('takes a profile of a few hundred cases, and refuses a body over 1 MiB', async () => {
        const document = exampleProfile()
        const [first] = document.cases
        if (!first) throw new Error('no case')
        const cases = Array.from(
            {
                length: 300,
            },
            (_, index) => ({
                ...first,
                id: `c${index}`,
            }),
        )
        const big = await save({
            ...document,
            cases,
        })
        expect(big.status).toBe(200)
        expect(JSON.stringify(cases).length).toBeGreaterThan(200_000)

        const huge = await save({
            ...document,
            story: {
                aboutMe: 'x'.repeat(1024 * 1024),
            },
        })
        expect(huge.status).toBe(413)
    })

    it('serves the JSON Schema of the document', async () => {
        const res = await read(`${PATH}/schema`)
        expect(res.status).toBe(200)
        expect(res.body.$schema).toBe('https://json-schema.org/draft/2020-12/schema')
        expect(Object.keys(res.body.properties)).toContain('cases')
    })

    it('keeps an answer in the answers bank as a new version, replacing one with the same id', async () => {
        const userId = '019a5f00-0000-7000-8000-00000000e00a'
        const person = await t.as(userId)
        const none = await person.post(`${PATH}/answers`).send({
            questionClass: 'motivation.company',
            locale: 'en',
            text: 'The product.',
        })
        expect(none.status).toBe(404)
        await save(
            {
                ...exampleProfile(),
                answers: [],
            },
            undefined,
            userId,
        )
        const first = await person.post(`${PATH}/answers`).send({
            questionClass: 'motivation.company',
            locale: 'en',
            text: 'I want to build tools developers rely on.',
        })
        expect(first.status).toBe(200)
        expect(first.body).toMatchObject({
            id: 'motivation-company',
            version: 2,
        })
        const second = await person.post(`${PATH}/answers`).send({
            questionClass: 'motivation.company',
            locale: 'en',
            text: 'Another one.',
        })
        expect(second.body.id).toBe('motivation-company-2')
        const replaced = await person.post(`${PATH}/answers`).send({
            id: 'motivation-company',
            questionClass: 'motivation.company',
            locale: 'en',
            text: 'Replaced.',
            baseVersion: 3,
        })
        expect(replaced.body.version).toBe(4)
        const stale = await person.post(`${PATH}/answers`).send({
            questionClass: 'motivation.role',
            locale: 'en',
            text: 'Late.',
            baseVersion: 3,
        })
        expect(stale.status).toBe(409)
        const document = (await read(PATH, userId)).body.document
        expect(
            document.answers.map((answer: { id: string; text: string }) => [
                answer.id,
                answer.text,
            ]),
        ).toEqual([
            [
                'motivation-company',
                'Replaced.',
            ],
            [
                'motivation-company-2',
                'Another one.',
            ],
        ])
        const bad = await person.post(`${PATH}/answers`).send({
            questionClass: 'Not A Class',
            locale: 'en',
            text: 'x',
        })
        expect(bad.status).toBe(400)
    })
})
