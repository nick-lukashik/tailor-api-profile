import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { exampleProfile, withBaseCv } from './fixtures/profile.js'
import { startApp, type TestApp } from './harness.js'

const IMPORT = '/api/v1/profile/base-cv/import'
const PREVIEW = '/api/v1/profile/base-cv/preview'
const fixture = (name: string) => new URL(`./fixtures/base-cv/${name}`, import.meta.url)
const TEX = readFileSync(fixture('alex-example-cv.tex'))
const PDF = readFileSync(fixture('alex-example-cv.pdf'))

/** The invented person with c2 as an inactive case and no base CV yet: what an import starts from. */
const beforeImport = () => ({
    ...withBaseCv(),
    baseCv: exampleProfile().baseCv,
})

const hasPdftotext = (() => {
    try {
        execFileSync('pdftotext', [
            '-v',
        ])
        return true
    } catch {
        return false
    }
})()

describe('base CV', () => {
    let t: TestApp

    beforeAll(async () => {
        t = await startApp({
            PDFTOTEXT_PATH: fileURLToPath(fixture('fake-pdftotext.mjs')),
        })
    })
    afterAll(async () => {
        await t?.close()
    })
    beforeEach(() => t.tex.reset())

    const upload = async (content: Buffer, filename: string) =>
        (await t.as()).post(IMPORT).attach('file', content, filename)

    it('needs a token with the tailor role', async () => {
        expect((await t.http().post(IMPORT).attach('file', TEX, 'cv.tex')).status).toBe(401)
        expect((await t.http().get(PREVIEW)).status).toBe(401)
    })

    it('reads a .tex before the first save: the structure, but no employment matches', async () => {
        const res = await upload(TEX, 'cv.tex')
        expect(res.status).toBe(200)
        expect(res.body.baseCv).toMatchObject({
            title: 'Senior Product Engineer (Example)',
            employments: [],
        })
        expect(res.body.warnings).toHaveLength(2)
        expect((await (await t.as()).get(PREVIEW)).status).toBe(404)
    })

    it('reads a .tex into a base CV matched to the profile, saving nothing', async () => {
        expect(
            (
                await (await t.as()).put('/api/v1/profile').send({
                    document: beforeImport(),
                })
            ).status,
        ).toBe(200)
        const res = await upload(TEX, 'alex.tex')
        expect(res.status).toBe(200)
        expect(res.body.baseCv).toEqual({
            title: 'Senior Product Engineer (Example)',
            stackLine: 'TypeScript · React · Node.js',
            summary:
                "Product engineer with **8+ years** of web products for marketplaces and banks. Strongest where a product meets payments.\n\nShips small teams' ideas to production, 100% of them on time.",
            employments: [
                {
                    employmentId: 'acme',
                    caseIds: [
                        'c2',
                        'c1',
                        'acme-cv-1',
                    ],
                },
            ],
            skillRows: [
                {
                    label: 'Frontend',
                    items: [
                        'React',
                        'Next.js',
                    ],
                },
                {
                    label: 'Backend',
                    items: [
                        'Node.js',
                        'Python (FastAPI, Django)',
                        'unit',
                        'integration and E2E testing',
                    ],
                },
            ],
        })
        expect(res.body.cases.matched.map((item: { caseId: string }) => item.caseId).sort()).toEqual([
            'c1',
            'c2',
        ])
        expect(res.body.cases.proposed).toEqual([
            expect.objectContaining({
                id: 'acme-cv-1',
                variants: expect.objectContaining({
                    full: 'Ran the weekly release train for four teams and wrote the runbook.',
                }),
            }),
        ])
        // Contoso is not an employment of this profile.
        expect(res.body.warnings).toEqual([
            expect.stringContaining('"Backend Engineer | Contoso Example"'),
        ])
        expect((await (await t.as()).get('/api/v1/profile')).body.version).toBe(1)
    })

    it('reads a PDF through pdftotext', async () => {
        const res = await upload(PDF, 'alex.pdf')
        expect(res.status).toBe(200)
        expect(res.body.baseCv).toMatchObject({
            title: 'Senior Product Engineer (Example)',
            stackLine: 'TypeScript · React · Node.js',
            employments: [
                {
                    employmentId: 'acme',
                    caseIds: [
                        'c2',
                        'c1',
                        'acme-cv-1',
                    ],
                },
            ],
        })
    })

    it('refuses what is not one .tex or PDF, over 2 MiB, or an unreadable PDF', async () => {
        const none = await (await t.as()).post(IMPORT)
        expect(none.status).toBe(400)
        expect(none.body.details).toEqual([
            {
                path: 'file',
                message: 'Send one .tex or .pdf file in the form field "file"',
                code: 'invalid_file',
            },
        ])
        expect((await upload(Buffer.from('just words'), 'cv.txt')).body.code).toBe('VALIDATION_FAILED')
        expect((await upload(Buffer.from('just words'), 'cv.pdf')).status).toBe(400)
        expect((await (await t.as()).post(IMPORT).attach('other', TEX, 'cv.tex')).status).toBe(400)
        const large = await upload(
            Buffer.concat([
                PDF,
                Buffer.alloc(2 * 1024 * 1024),
            ]),
            'big.pdf',
        )
        expect(large.status).toBe(413)
        expect(large.body.code).toBe('PAYLOAD_TOO_LARGE')
        const broken = await upload(Buffer.from('%PDF-1.4 broken'), 'broken.pdf')
        expect(broken.status).toBe(422)
        expect(broken.body).toMatchObject({
            code: 'UNPROCESSABLE',
            message: 'The file is not a readable PDF',
        })
    })

    it('saves a base CV, previews it and prints it in cv.pdf', async () => {
        const saved = await (await t.as()).put('/api/v1/profile').send({
            document: withBaseCv(),
        })
        expect(saved.status).toBe(200)
        const preview = await (await t.as()).get(PREVIEW)
        expect(preview.status).toBe(200)
        expect(preview.body).toMatchObject({
            version: saved.body.version,
            selection: 'baseCv',
            title: 'Senior Product Engineer (Example)',
            employments: [
                {
                    employmentId: 'acme',
                    bullets: [
                        {
                            caseId: 'c2',
                        },
                        {
                            caseId: 'c1',
                        },
                    ],
                },
            ],
            issues: [],
        })
        expect((await (await t.as()).get('/api/v1/profile/cv.pdf')).status).toBe(200)
        expect(t.tex.calls[0]?.body.document).toMatchObject({
            headline: 'Senior Product Engineer (Example)',
            summary: preview.body.summary,
            skills: preview.body.skillRows,
        })
    })

    it('refuses a base CV naming a case that does not exist', async () => {
        const document = withBaseCv()
        const res = await (await t.as()).put('/api/v1/profile').send({
            document: {
                ...document,
                baseCv: {
                    ...document.baseCv,
                    employments: [
                        {
                            employmentId: 'acme',
                            caseIds: [
                                'gone',
                            ],
                        },
                    ],
                },
            },
        })
        expect(res.status).toBe(400)
        expect(res.body.details).toEqual([
            {
                path: 'document.baseCv.employments.0.caseIds.0',
                message: 'no case "gone"',
                code: 'unknown_case',
            },
        ])
    })
})

describe('base CV import without pdftotext', () => {
    let t: TestApp

    beforeAll(async () => {
        t = await startApp({
            PDFTOTEXT_PATH: '/nonexistent/pdftotext',
        })
    })
    afterAll(async () => {
        await t?.close()
    })

    it('answers 503 for a PDF and still reads a .tex', async () => {
        const pdf = await (await t.as()).post(IMPORT).attach('file', PDF, 'cv.pdf')
        expect(pdf.status).toBe(503)
        expect(pdf.headers['retry-after']).toBe('60')
        expect((await (await t.as()).post(IMPORT).attach('file', TEX, 'cv.tex')).status).toBe(200)
    })
})

// Poppler itself where it is installed (the image has it; CI and a Mac may not).
describe.skipIf(!hasPdftotext)('base CV import with poppler', () => {
    let t: TestApp

    beforeAll(async () => {
        t = await startApp({
            PDFTOTEXT_PATH: 'pdftotext',
        })
    })
    afterAll(async () => {
        await t?.close()
    })

    it('reads the invented PDF as the stand-in says, and refuses a broken one', async () => {
        const res = await (await t.as()).post(IMPORT).attach('file', PDF, 'cv.pdf')
        expect(res.status).toBe(200)
        expect(res.body.baseCv.title).toBe('Senior Product Engineer (Example)')
        expect(
            (await (await t.as()).post(IMPORT).attach('file', Buffer.from('%PDF-1.4 broken'), 'cv.pdf')).status,
        ).toBe(422)
    })
})
