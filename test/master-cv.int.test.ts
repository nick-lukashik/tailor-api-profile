import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { exampleProfile } from './fixtures/profile.js'
import { startApp, type TestApp } from './harness.js'
import { TEST_PDF, TEX_TEST_TOKEN, type TexAnswer, texError } from './tex.js'

const PATH = '/api/v1/profile/cv.pdf'
const NAME = 'Alex-Example-Senior-Full-Stack-Engineer-CV.pdf'
const busy = texError(429, 'RATE_LIMITED', 'Every build slot is busy')

describe('master CV', () => {
    let t: TestApp

    beforeAll(async () => {
        t = await startApp()
    })
    afterAll(async () => {
        await t?.close()
    })
    beforeEach(() => t.tex.reset())

    const save = async (document: unknown) =>
        (await t.as()).put('/api/v1/profile').send({
            document,
        })
    const pdf = async () =>
        (await t.as())
            .get(PATH)
            .buffer(true)
            .parse((stream, done) => {
                const chunks: Buffer[] = []
                stream.on('data', (chunk: Buffer) => chunks.push(chunk))
                stream.on('end', () => done(null, Buffer.concat(chunks)))
            })

    it('is 404 without a profile, and asks the PDF tool for nothing', async () => {
        const res = await (await t.as()).get(PATH)
        expect(res.status).toBe(404)
        expect(res.body.code).toBe('NOT_FOUND')
        expect(t.tex.calls).toEqual([])
    })

    it('needs a token (401) with the tailor role (403)', async () => {
        const anonymous = await t.http().get(PATH)
        expect(anonymous.status).toBe(401)
        expect(anonymous.body.code).toBe('UNAUTHORIZED')
        const stranger = await (await t.as('019a5f00-0000-7000-8000-00000000f006', [])).get(PATH)
        expect(stranger.status).toBe(403)
        expect(stranger.body.code).toBe('FORBIDDEN')
        expect(t.tex.calls).toEqual([])
    })

    it('streams the PDF built from the current profile, inline under the CV name', async () => {
        expect((await save(exampleProfile())).status).toBe(200)
        const res = await pdf()
        expect(res.status).toBe(200)
        expect(res.headers['content-type']).toBe('application/pdf')
        expect(res.headers['content-disposition']).toBe(`inline; filename="${NAME}"`)
        expect(res.headers['cache-control']).toBe('private, no-store')
        expect(Number(res.headers['content-length'])).toBe(TEST_PDF.length)
        expect(Buffer.compare(res.body as Buffer, TEST_PDF)).toBe(0)

        const [render, ...more] = t.tex.calls
        expect(more).toEqual([])
        expect(render?.path).toBe('/api/v1/cv/render')
        expect(render?.authorization).toBe(`Bearer ${TEX_TEST_TOKEN}`)
        expect(render?.body.template).toBe('minimal-violet')
        expect(render?.body.maxPages).toBe(2)
        expect(render?.body.document).toMatchObject({
            name: 'Alex Example',
            headline: 'Senior Full-Stack Engineer',
            phoneDigits: '+15550100000',
            jobs: [
                {
                    company: 'Acme Example',
                    dates: 'Mar 2022 – Present',
                    bullets: [
                        {
                            id: 'c1',
                            text: 'Rebuilt the checkout with server rendering, so it loads twice as fast.',
                        },
                    ],
                },
            ],
        })
        expect(
            await t.metric('tex_renders_total', {
                outcome: 'ok',
            }),
        ).toBe(1)
    })

    it('answers 422 with what a CV needs, before any build', async () => {
        const document = exampleProfile()
        document.summary = []
        await save(document)
        const res = await (await t.as()).get(PATH)
        expect(res.status).toBe(422)
        expect(res.body).toMatchObject({
            code: 'UNPROCESSABLE',
            message: 'The profile does not make a CV yet',
            details: [
                {
                    path: 'summary',
                    message: expect.stringMatching(/^CV summary: /),
                },
            ],
        })
        expect(t.tex.calls).toEqual([])
        await save(exampleProfile())
    })

    it('tries again when the tool is busy, and answers with the PDF once a slot is free', async () => {
        t.tex.next(busy, busy)
        const res = await pdf()
        expect(res.status).toBe(200)
        expect(Buffer.compare(res.body as Buffer, TEST_PDF)).toBe(0)
        expect(t.tex.calls).toHaveLength(3)
    })

    it('answers 503 with retry-after when the tool stays busy', async () => {
        t.tex.answer(busy)
        const res = await (await t.as()).get(PATH)
        expect(res.status).toBe(503)
        expect(res.headers['retry-after']).toBe('5')
        expect(res.body).toEqual({
            code: 'UNAVAILABLE',
            message: 'The PDF tool is busy, retry in a few seconds',
            requestId: res.headers['x-request-id'],
        })
        expect(t.tex.calls).toHaveLength(3)
        expect(
            await t.metric('tex_renders_total', {
                outcome: 'busy',
            }),
        ).toBe(1)
    })

    it("maps the tool's other errors: 422 with its message, 503 with retry-after for the rest, once", async () => {
        const cases: [
            TexAnswer,
            number,
            Record<string, unknown>,
            string | undefined,
        ][] = [
            [
                texError(422, 'UNPROCESSABLE', 'The CV takes 3 pages, more than 2'),
                422,
                {
                    code: 'UNPROCESSABLE',
                    message: 'The CV takes 3 pages, more than 2',
                },
                undefined,
            ],
            [
                texError(422, 'UNPROCESSABLE', 'TeX failed', [
                    {
                        path: 'log',
                        message: '! Undefined control sequence.',
                    },
                ]),
                422,
                {
                    code: 'UNPROCESSABLE',
                    message: 'TeX failed',
                    details: [
                        {
                            path: 'log',
                            message: '! Undefined control sequence.',
                        },
                    ],
                },
                undefined,
            ],
            [
                texError(400, 'VALIDATION_FAILED', 'Request validation failed', [
                    {
                        path: 'document.name',
                        message: 'Too big',
                    },
                ]),
                422,
                {
                    code: 'UNPROCESSABLE',
                    message: 'The profile does not fit the CV template',
                },
                undefined,
            ],
            [
                texError(504, 'TIMEOUT', 'TeX build timed out'),
                503,
                {
                    code: 'UNAVAILABLE',
                    message: 'The CV took too long to build, retry later',
                },
                '30',
            ],
            [
                texError(401, 'UNAUTHORIZED', 'Service token required'),
                503,
                {
                    code: 'UNAVAILABLE',
                    message: 'The PDF tool is unavailable, retry later',
                },
                '60',
            ],
            [
                (_req, res) => {
                    res.writeHead(500)
                    res.end('not json')
                },
                503,
                {
                    code: 'UNAVAILABLE',
                },
                '60',
            ],
        ]
        for (const [answer, status, body, retryAfter] of cases) {
            t.tex.reset()
            t.tex.answer(answer)
            const res = await (await t.as()).get(PATH)
            expect(res.status, JSON.stringify(body)).toBe(status)
            expect(res.headers['retry-after'], JSON.stringify(body)).toBe(retryAfter)
            expect(res.body).toMatchObject({
                ...body,
                requestId: res.headers['x-request-id'],
            })
            expect(t.tex.calls).toHaveLength(1)
        }
    })

    it('reports the tool in readiness without failing it', async () => {
        const up = await t.http().get('/health/ready')
        expect(up.status).toBe(200)
        expect(up.body.info.tex).toMatchObject({
            status: 'up',
        })
        t.tex.ready(false)
        const down = await t.http().get('/health/ready')
        expect(down.status).toBe(200)
        expect(down.body.status).toBe('degraded')
        expect(down.body.info.postgres).toMatchObject({
            status: 'up',
        })
    })
})

describe('master CV: the PDF tool not there', () => {
    let t: TestApp

    afterAll(async () => {
        await t?.close()
    })

    it('answers 503 with retry-after when nothing listens at TEX_URL, and stays ready', async () => {
        t = await startApp({
            // A port nothing listens on.
            TEX_URL: 'http://127.0.0.1:9',
        })
        await (await t.as()).put('/api/v1/profile').send({
            document: exampleProfile(),
        })
        const res = await (await t.as()).get(PATH)
        expect(res.status).toBe(503)
        expect(res.headers['retry-after']).toBe('15')
        expect(res.body).toMatchObject({
            code: 'UNAVAILABLE',
            message: 'The PDF tool is unavailable, retry later',
        })
        expect(
            await t.metric('tex_renders_total', {
                outcome: 'unreachable',
            }),
        ).toBe(1)
        expect((await (await t.as()).get('/api/v1/profile')).status).toBe(200)
        expect((await t.http().get('/health/ready')).status).toBe(200)
    })
})
