import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'
import { runMigrations } from '../src/common/database/database.js'
import { migrationsFolder } from '../src/db/migrations.js'
import { documentHash } from '../src/profile/canonical-json.js'
import { exampleProfile } from './fixtures/profile.js'

const PERSON = '019a5f00-0000-7000-8000-00000000d001'
const OTHER = '019a5f00-0000-7000-8000-00000000d002'

/** A document saved before D-161, with texts that test the canonical JSON in SQL. */
function oldDocument() {
    const profile = exampleProfile()
    return {
        ...profile,
        employments: profile.employments.map(employment => ({
            ...employment,
            aiOnly: true,
        })),
        skills: profile.skills.map(row => ({
            ...row,
            aiOnly: false,
        })),
        summary: [
            {
                id: 'tricky',
                full: 'Quotes " and \\ back, a tab\there, a line\nbreak, \u0001 control, \u007f, é, 漢字, 🚀 and </tags>',
                compact: '',
                aiOnly: true,
            },
        ],
    }
}

const withoutAiOnly = (document: ReturnType<typeof oldDocument>) => ({
    ...document,
    employments: document.employments.map(({ aiOnly, ...employment }) => employment),
    skills: document.skills.map(({ aiOnly, ...row }) => row),
    summary: document.summary.map(({ aiOnly, ...item }) => item),
})

/** Its own database: migrated to 0000, rows of the old shape written, then the rest applied. */
describe('migration 0001: aiOnly dropped from stored documents', () => {
    const name = `drop_ai_only_${process.pid}_${Date.now()}`
    const url = (() => {
        const parsed = new URL(inject('databaseUrl'))
        parsed.pathname = `/${name}`
        return parsed.toString()
    })()
    const admin = () =>
        new pg.Client({
            connectionString: inject('databaseUrl'),
        })
    const first = mkdtempSync(join(tmpdir(), 'migrations-'))
    let client: pg.Client

    beforeAll(async () => {
        const server = admin()
        await server.connect()
        await server.query(`create database ${name}`)
        await server.end()

        // Only the first migration, as the database is before this release.
        const journal = JSON.parse(readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8'))
        mkdirSync(join(first, 'meta'))
        writeFileSync(
            join(first, 'meta', '_journal.json'),
            JSON.stringify({
                ...journal,
                entries: journal.entries.slice(0, 1),
            }),
        )
        copyFileSync(join(migrationsFolder, '0000_init.sql'), join(first, '0000_init.sql'))
        await runMigrations(url, first)

        client = new pg.Client({
            connectionString: url,
        })
        await client.connect()
        const old = oldDocument()
        for (const [userId, document, sha256] of [
            [
                PERSON,
                old,
                documentHash(old),
            ],
            [
                OTHER,
                exampleProfile(),
                'a'.repeat(64),
            ],
        ] as const) {
            await client.query('insert into profiles (user_id, version, document, sha256) values ($1, 1, $2, $3)', [
                userId,
                document,
                sha256,
            ])
            await client.query(
                'insert into profile_snapshots (user_id, version, document, sha256) values ($1, 1, $2, $3)',
                [
                    userId,
                    document,
                    sha256,
                ],
            )
        }
        await runMigrations(url, migrationsFolder)
    })
    afterAll(async () => {
        await client?.end()
        const server = admin()
        await server.connect()
        await server.query(`drop database if exists ${name} with (force)`)
        await server.end()
        rmSync(first, {
            recursive: true,
            force: true,
        })
    })

    it('drops the field from the current document and the snapshots, with the hash the code computes', async () => {
        const expected = withoutAiOnly(oldDocument())
        for (const table of [
            'profiles',
            'profile_snapshots',
        ]) {
            const { rows } = await client.query(`select document, sha256 from ${table} where user_id = $1`, [
                PERSON,
            ])
            expect(rows[0].document).toEqual(expected)
            expect(rows[0].sha256).toBe(documentHash(expected))
        }
    })

    it('leaves a document without the field as it is', async () => {
        const { rows } = await client.query('select document, sha256 from profiles where user_id = $1', [
            OTHER,
        ])
        expect(rows[0]).toEqual({
            document: exampleProfile(),
            sha256: 'a'.repeat(64),
        })
    })
})
