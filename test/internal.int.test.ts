import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { exampleProfile } from './fixtures/profile.js'
import { OWNER, startApp, type TestApp } from './harness.js'

describe('the internal routes for other Tailor services', () => {
    let t: TestApp

    beforeAll(async () => {
        t = await startApp()
        const document = exampleProfile()
        const saved = await (await t.as()).put('/api/v1/profile').send({
            document: {
                ...document,
                employments: [
                    ...document.employments,
                    {
                        ...document.employments[0],
                        id: 'side-ai',
                        // Retired (D-181): accepted and dropped.
                        aiOnly: true,
                        order: 9,
                        projects: [],
                    },
                ],
                cases: [
                    ...document.cases,
                    {
                        ...document.cases[0],
                        id: 'ai-case',
                        employmentId: 'side-ai',
                        projectId: undefined,
                        achievementGroup: undefined,
                    },
                ],
            },
        })
        expect(saved.status).toBe(200)
    })
    afterAll(async () => {
        await t?.close()
    })

    it('opens to the service token only', async () => {
        expect((await t.http().get(`/api/v1/internal/profiles/${OWNER}`)).status).toBe(401)
        expect((await (await t.as()).get(`/api/v1/internal/profiles/${OWNER}`)).status).toBe(401)
        const res = await t.internal().get(`/api/v1/internal/profiles/${OWNER}`)
        expect(res.status).toBe(200)
        expect(res.body.version).toBe(1)
        expect((await t.internal().get('/api/v1/internal/profiles/019a5f00-0000-7000-8000-00000000ffff')).status).toBe(
            404,
        )
    })

    it('tells what the base CV holds: all the experience, withAiOnly ignored', async () => {
        const res = await t.internal().get(`/api/v1/internal/profiles/${OWNER}/base-cv`)
        expect(res.status).toBe(200)
        expect(res.body.version).toBe(1)
        expect(res.body).not.toHaveProperty('withAiOnly')
        expect(res.body.caseIds).toEqual(
            expect.arrayContaining([
                'c1',
                'ai-case',
            ]),
        )
        expect(res.body.employments.map((employment: { id: string }) => employment.id)).toContain('side-ai')
        const old = await t.internal().get(`/api/v1/internal/profiles/${OWNER}/base-cv?withAiOnly=false`)
        expect(old.body).toEqual(res.body)
    })
})
