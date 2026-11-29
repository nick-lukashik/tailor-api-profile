import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { HealthRegistry } from '../src/common/health/health.registry.js'
import { Metrics } from '../src/common/metrics/metrics.js'
import { startApp, type TestApp } from './harness.js'

describe('health, OpenAPI, metrics', () => {
    let t: TestApp

    beforeAll(async () => {
        t = await startApp()
    })
    afterAll(async () => {
        await t?.close()
    })

    it('live answers without checking dependencies', async () => {
        const res = await t.http().get('/health/live')
        expect(res.status).toBe(200)
        expect(res.headers['x-app-version']).toBe('test')
    })

    it('ready reports Postgres and the PDF tool', async () => {
        const res = await t.http().get('/health/ready')
        expect(res.status).toBe(200)
        expect(res.body.status).toBe('ok')
        expect(Object.keys(res.body.info).sort()).toEqual([
            'postgres',
            'tex',
        ])
    })

    it('ready answers 503 while a dependency is down', async () => {
        t.app.get(HealthRegistry).register('broken', async () => {
            throw new Error('connection refused')
        })
        const res = await t.http().get('/health/ready')
        expect(res.status).toBe(503)
        expect(res.body.status).toBe('error')
        expect(res.body.error.broken).toMatchObject({
            status: 'down',
        })
    })

    it('serves the OpenAPI document generated from the Zod schemas', async () => {
        const res = await t.http().get('/openapi.json')
        expect(res.status).toBe(200)
        expect(res.body.info.title).toBe('tailor-api-profile')
        expect(Object.keys(res.body.paths).sort()).toEqual([
            '/api/v1/internal/profiles/{userId}',
            '/api/v1/internal/profiles/{userId}/base-cv',
            '/api/v1/internal/profiles/{userId}/cv-input',
            '/api/v1/me',
            '/api/v1/profile',
            '/api/v1/profile/answers',
            '/api/v1/profile/base-cv/import',
            '/api/v1/profile/base-cv/preview',
            '/api/v1/profile/cv.pdf',
            '/api/v1/profile/schema',
            '/api/v1/profile/versions',
            '/api/v1/profile/versions/{version}',
        ])
        const { schemas } = res.body.components
        expect(schemas.Profile.required).toEqual([
            'version',
            'updatedAt',
            'document',
        ])
        expect(schemas.SaveProfile.required).toEqual([
            'document',
        ])
        expect(schemas.ProfileConflict.required).toContain('currentVersion')
        const { put } = res.body.paths['/api/v1/profile']
        expect(put.requestBody.content['application/json'].schema).toEqual({
            $ref: '#/components/schemas/SaveProfile',
        })
        expect(put.responses['409'].content['application/json'].schema).toEqual({
            $ref: '#/components/schemas/ProfileConflict',
        })
        expect(put.security).toEqual([
            {
                bearer: [],
            },
        ])
        expect(Object.keys(res.body.paths['/api/v1/profile/cv.pdf'].get.responses['200'].content)).toEqual([
            'application/pdf',
        ])
    })

    it('counts requests by route template', async () => {
        await t.http().get('/api/v1/profile/versions/7')
        const scrape = await t.app.get(Metrics).scrape()
        expect(scrape).toMatch(
            /http_server_requests_total\{method="GET",route="\/api\/v1\/profile\/versions\/:version",status_class="4xx"/,
        )
    })

    it('answers unknown routes with the contract body', async () => {
        const res = await t.http().get('/api/v1/unknown')
        expect(res.status).toBe(404)
        expect(res.body.code).toBe('NOT_FOUND')
    })
})
