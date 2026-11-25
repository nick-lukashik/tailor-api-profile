import { describe, expect, it } from 'vitest'
import { envSchema } from './env.js'

const base = {
    DATABASE_URL: 'postgres://app:app@localhost:5432/app',
    TEX_TOKEN: 'test-tex-token-0123456789abcdef0123456789',
    INTERNAL_API_TOKEN: 'test-internal-token-0123456789abcdef',
}

const issuePaths = (input: Record<string, string>) =>
    envSchema.safeParse(input).error?.issues.map(issue => issue.path.join('.'))

describe('env', () => {
    it('defaults to id tokens and the addresses inside the cluster', () => {
        expect(envSchema.parse(base)).toMatchObject({
            ACCESS_MODE: 'token',
            ID_JWKS_URL: 'http://id-api.prod.svc/.well-known/jwks.json',
            TEX_URL: 'http://tailor-api-tex.prod.svc',
        })
    })

    it('needs the database, the token of the PDF tool and its own service token, 32 characters at least', () => {
        expect(issuePaths({})).toEqual([
            'DATABASE_URL',
            'TEX_TOKEN',
            'INTERNAL_API_TOKEN',
        ])
        expect(
            issuePaths({
                ...base,
                TEX_TOKEN: 'short',
            }),
        ).toEqual([
            'TEX_TOKEN',
        ])
    })

    it('allows the open mode anywhere but production', () => {
        expect(
            envSchema.parse({
                ...base,
                ACCESS_MODE: 'open',
            }).ACCESS_MODE,
        ).toBe('open')
        expect(
            issuePaths({
                ...base,
                ACCESS_MODE: 'open',
                NODE_ENV: 'production',
            }),
        ).toEqual([
            'ACCESS_MODE',
        ])
        expect(
            issuePaths({
                ...base,
                ACCESS_MODE: 'anyone',
            }),
        ).toEqual([
            'ACCESS_MODE',
        ])
    })
})
