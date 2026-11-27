import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { OPEN_USER_ID, TAILOR_ROLE } from '../src/access/access.guard.js'
import { profiles } from '../src/db/schema.js'
import { exampleProfile } from './fixtures/profile.js'
import { OWNER, startApp, type TestApp } from './harness.js'

const STRANGER = '019a5f00-0000-7000-8000-00000000c003'

type Route = {
    method: 'get' | 'put' | 'post'
    path: string
}

/** Every route of people under /api/v1, from the OpenAPI document (the internal ones take a service token: `internal.int.test.ts`). */
async function routesOf(t: TestApp): Promise<Route[]> {
    const { body } = await t.http().get('/openapi.json')
    return Object.entries(body.paths as Record<string, Record<string, unknown>>)
        .filter(([path]) => !path.startsWith('/api/v1/internal/'))
        .flatMap(([path, methods]) =>
            Object.keys(methods).map(method => ({
                method: method as Route['method'],
                path: path.replace('{version}', '1'),
            })),
        )
}

describe('access: id tokens and the tailor role', () => {
    let t: TestApp
    let routes: Route[]

    beforeAll(async () => {
        t = await startApp()
        routes = await routesOf(t)
    })
    afterAll(async () => {
        await t?.close()
    })

    it('answers 401 without a token on every route', async () => {
        expect(routes.map(route => `${route.method} ${route.path}`).sort()).toEqual([
            'get /api/v1/me',
            'get /api/v1/profile',
            'get /api/v1/profile/base-cv/preview',
            'get /api/v1/profile/cv.pdf',
            'get /api/v1/profile/schema',
            'get /api/v1/profile/versions',
            'get /api/v1/profile/versions/1',
            'post /api/v1/profile/answers',
            'post /api/v1/profile/base-cv/import',
            'put /api/v1/profile',
        ])
        for (const route of routes) {
            const res = await t.http()[route.method](route.path).send({})
            expect(res.status, `${route.method} ${route.path}`).toBe(401)
            expect(res.body).toEqual({
                code: 'UNAUTHORIZED',
                message: 'Access token required',
                requestId: res.headers['x-request-id'],
            })
        }
    })

    it('answers 401 for a token it cannot trust', async () => {
        const forged = [
            await t.identity.token(OWNER, {
                expiresIn: '-1m',
            }),
            await t.identity.token(OWNER, {
                audience: 'another-audience',
            }),
            await t.identity.token(OWNER, {
                issuer: 'https://id.elsewhere.test',
            }),
            await t.identity.token(OWNER, {
                signedBy: 'stranger',
            }),
            'not.a.token',
        ]
        for (const token of forged) {
            const res = await t.http().get('/api/v1/profile').set('authorization', `Bearer ${token}`)
            expect(res.status).toBe(401)
            expect(res.body.code).toBe('UNAUTHORIZED')
        }
        const scheme = await t
            .http()
            .get('/api/v1/profile')
            .set('authorization', `Token ${await t.identity.token(OWNER)}`)
        expect(scheme.status).toBe(401)
    })

    it('answers 403 FORBIDDEN to a valid token without the tailor role, on every route but /me', async () => {
        for (const roles of [
            [],
            [
                'owner',
                'support',
            ],
            [
                'Tailor',
                'tailors',
            ],
        ]) {
            const as = await t.as(STRANGER, roles)
            for (const route of routes.filter(item => item.path !== '/api/v1/me')) {
                const res = await as[route.method](route.path).send({
                    document: {},
                })
                expect(res.status, `${roles.join(',')} ${route.method} ${route.path}`).toBe(403)
                expect(res.body).toEqual({
                    code: 'FORBIDDEN',
                    message: 'Forbidden',
                    requestId: res.headers['x-request-id'],
                })
            }
        }
        expect(await t.db.$count(profiles)).toBe(0)
    })

    it('lets in anyone whose token carries the role, among others', async () => {
        const as = await t.as(STRANGER, [
            'support',
            TAILOR_ROLE,
        ])
        expect((await as.get('/api/v1/profile/versions')).status).toBe(200)
    })

    it('/me tells anyone signed in their id and whether Tailor is open to them', async () => {
        const owner = await (await t.as()).get('/api/v1/me')
        expect(owner.status).toBe(200)
        expect(owner.body).toEqual({
            userId: OWNER,
            allowed: true,
        })
        const stranger = await (await t.as(STRANGER, [])).get('/api/v1/me')
        expect(stranger.status).toBe(200)
        expect(stranger.body).toEqual({
            userId: STRANGER,
            allowed: false,
        })
    })
})

describe('access: id-api keys unreachable', () => {
    let t: TestApp

    beforeAll(async () => {
        // A port nothing listens on: the keys cannot be fetched.
        t = await startApp({
            ID_JWKS_URL: 'http://127.0.0.1:9/.well-known/jwks.json',
        })
    })
    afterAll(async () => {
        await t?.close()
    })

    it('answers 503 UNAVAILABLE, not 401: the token may be fine', async () => {
        const res = await (await t.as()).get('/api/v1/me')
        expect(res.status).toBe(503)
        expect(res.body).toMatchObject({
            code: 'UNAVAILABLE',
        })
    })
})

describe('access: the open mode', () => {
    let t: TestApp

    beforeAll(async () => {
        t = await startApp({
            ACCESS_MODE: 'open',
            // Never asked for.
            ID_JWKS_URL: 'http://127.0.0.1:9/.well-known/jwks.json',
        })
    })
    afterAll(async () => {
        await t?.close()
    })

    it('asks for no token: everyone is the one local person, with the role', async () => {
        const me = await t.http().get('/api/v1/me')
        expect(me.status).toBe(200)
        expect(me.body).toEqual({
            userId: OPEN_USER_ID,
            allowed: true,
        })
        expect((await t.http().get('/api/v1/profile')).status).toBe(404)
        const saved = await t.http().put('/api/v1/profile').send({
            document: exampleProfile(),
        })
        expect(saved.status).toBe(200)
        const [row] = await t.db.select().from(profiles)
        expect(row?.userId).toBe(OPEN_USER_ID)
        expect((await t.http().get('/api/v1/profile/cv.pdf')).status).toBe(200)
    })

    it('ignores a token, even one it could not trust', async () => {
        const res = await t.http().get('/api/v1/profile').set('authorization', 'Bearer not.a.token')
        expect(res.status).toBe(200)
        expect(res.body.version).toBe(1)
    })
})
