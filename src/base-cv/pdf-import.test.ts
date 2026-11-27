import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parsePdfText } from './pdf-import.js'

/** What `pdftotext -layout` (poppler 25) prints for test/fixtures/base-cv/alex-example-cv.pdf. */
const layout = readFileSync(new URL('../../test/fixtures/base-cv/alex-example-cv.layout.txt', import.meta.url), 'utf8')

describe('parsePdfText', () => {
    it('splits the layout text into header, summary, skills and jobs', () => {
        expect(parsePdfText(layout)).toEqual({
            name: 'Alex Example',
            title: 'Senior Product Engineer (Example)',
            stackLine: 'TypeScript · React · Node.js',
            summary: [
                'Product engineer with 8+ years of web products for marketplaces and banks, from the first sketch to production support. Strongest where a product meets payments, queues and slow third-party services that fail in unexpected ways.',
                'Ships small teams’ ideas to production with React, Node.js and PostgreSQL, and keeps them fast.',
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
                        'Python (FastAPI)',
                        'REST',
                        'GraphQL',
                        'PostgreSQL',
                        'Redis',
                        'RabbitMQ',
                        'Docker',
                        'Kubernetes',
                        'GitHub Actions',
                        'unit',
                        'integration and E2E testing',
                        'observability',
                    ],
                },
            ],
            jobs: [
                {
                    title: 'Senior Software Engineer',
                    company: 'Acme Example',
                    dates: 'Mar 2022 – Present',
                    location: 'Remote',
                    description: 'An example marketplace.',
                    bullets: [
                        'Moved payments to a queue, so no order is charged twice.',
                        'Rebuilt the checkout with server rendering, so it loads twice as fast for every customer on slow mobile networks across the region.',
                        'Ran the weekly release train for four teams and wrote the runbook the support team still uses for every incident.',
                    ],
                },
                {
                    title: 'Backend Engineer',
                    company: 'Contoso Example',
                    dates: 'Feb 2019 – Feb 2022',
                    location: '',
                    description: 'An example bank.',
                    bullets: [
                        'Built the ledger service that records every transfer exactly once.',
                    ],
                },
            ],
            warnings: [],
        })
    })

    it('reads across a page break and joins a word broken after a hyphen', () => {
        const cv = parsePdfText(
            [
                'Alex Example      Engineer',
                'EXPERIENCE',
                'Engineer | Acme Example      2020 – 2021',
                '• Built a self-',
                '  hosted tool',
                '\f• Kept it running',
            ].join('\n'),
        )
        expect(cv.jobs[0]?.bullets).toEqual([
            'Built a self-hosted tool',
            'Kept it running',
        ])
    })

    it('warns when a PDF has no text', () => {
        expect(parsePdfText('\f\n').warnings).toEqual([
            'The PDF has no text: a scan cannot be read.',
        ])
    })
})
