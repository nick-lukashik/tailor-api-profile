import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseTexCv } from './tex-import.js'

const fixture = readFileSync(new URL('../../test/fixtures/base-cv/alex-example-cv.tex', import.meta.url), 'utf8')

describe('parseTexCv', () => {
    it('reads the header, summary, skills and jobs of the template family, not its definitions', () => {
        expect(parseTexCv(fixture)).toEqual({
            name: 'Alex Example',
            title: 'Senior Product Engineer (Example)',
            stackLine: 'TypeScript · React · Node.js',
            summary: [
                'Product engineer with **8+ years** of web products for marketplaces and banks. Strongest where a product meets payments.',
                "Ships small teams' ideas to production, 100% of them on time.",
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
            jobs: [
                {
                    title: 'Senior Software Engineer',
                    company: 'Acme Example',
                    dates: 'Mar 2022 – Present',
                    location: 'Remote',
                    description: 'An example marketplace',
                    bullets: [
                        'Moved **payments** to a queue, so no order is charged twice.',
                        'Rebuilt the checkout with server rendering, so it loads **twice as fast**.',
                        'Ran the weekly release train for four teams and wrote the runbook.',
                    ],
                },
                {
                    title: 'Backend Engineer',
                    company: 'Contoso Example',
                    dates: 'Feb 2019 – Feb 2022',
                    location: '',
                    description: 'An example bank',
                    bullets: [
                        'Built the ledger service that records every transfer **exactly once**.',
                    ],
                },
            ],
            warnings: [],
        })
    })

    it('takes a plain summary section and warns about what it cannot find', () => {
        const cv = parseTexCv('\\section*{Summary}\nBuilds things.\n\nAnd more.\n\\section{Other}\nx')
        expect(cv.summary).toEqual([
            'Builds things.',
            'And more.',
        ])
        expect(cv.warnings).toHaveLength(3)
    })
})
