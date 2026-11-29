import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_CV_RULES } from '../src/profile/profile.schemas.js'
import { exampleProfile, withBaseCv } from './fixtures/profile.js'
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

    it('gives the generator its input: the sections, the person it reads, the base CV resolved, the rules', async () => {
        const person = '019a5f00-0000-7000-8000-00000000c001'
        const path = `/api/v1/internal/profiles/${person}/cv-input`
        expect((await t.http().get(path)).status).toBe(401)
        expect((await t.internal().get(path)).status).toBe(404)
        const document = withBaseCv()
        const { cvRules, ...withoutRules } = document
        expect(
            (
                await (await t.as(person)).put('/api/v1/profile').send({
                    document: withoutRules,
                })
            ).status,
        ).toBe(200)
        const res = await t.internal().get(path)
        expect(res.status).toBe(200)
        expect(Object.keys(res.body).sort()).toEqual(
            [
                'profileVersion',
                'person',
                'career',
                'employments',
                'cases',
                'skills',
                'education',
                'languages',
                'summary',
                'story',
                'baseCv',
                'cvRules',
                'settings',
                'answers',
                'voice',
                'applicationFacts',
            ].sort(),
        )
        expect(res.body.profileVersion).toBe(1)
        expect(res.body.person).toEqual({
            name: 'Alex Example',
            headline: 'Senior Product Engineer (Example)',
            names: document.person.names,
            signatures: document.person.signatures,
            email: document.person.email,
            phone: document.person.phone,
            telegram: document.person.telegram,
            location: document.person.location,
            links: document.person.links,
            citizenship: document.person.citizenship,
            residence: document.person.residence,
        })
        expect(res.body.baseCv).toEqual({
            selection: 'baseCv',
            title: 'Senior Product Engineer (Example)',
            stackLine: 'TypeScript · React · Node.js',
            summary: [
                'Product engineer with **8+ years** of web products.',
                "Ships small teams' ideas to production.",
            ],
            employments: [
                {
                    employmentId: 'acme',
                    cases: [
                        document.cases[1],
                        document.cases[0],
                    ],
                },
            ],
            skillRows: document.baseCv.skillRows,
        })
        expect(res.body.cvRules).toEqual(DEFAULT_CV_RULES)
        expect(res.body.cases).toEqual(document.cases)
        expect(res.body.settings).toEqual(document.settings)
    })

    it('resolves an empty base CV to the master CV selection', async () => {
        const res = await t.internal().get(`/api/v1/internal/profiles/${OWNER}/cv-input`)
        expect(res.status).toBe(200)
        expect(res.body.baseCv.selection).toBe('profile')
        expect(res.body.baseCv.employments.map((entry: { employmentId: string }) => entry.employmentId)).toEqual([
            'acme',
            'side-ai',
        ])
        expect(res.body.baseCv.employments[0].cases[0]).toMatchObject({
            id: 'c1',
            variants: {
                full: expect.any(String),
            },
        })
    })
})
