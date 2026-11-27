import { describe, expect, it } from 'vitest'
import { withBaseCv } from '../../test/fixtures/profile.js'
import { profileDocumentSchema } from '../profile/profile.schemas.js'
import { matchToProfile, similarity, startMonth } from './matching.js'
import { emptyCv, type ParsedCv } from './parsed-cv.js'

/** The invented person: Acme with cases c1 and c2 and a fixed bullet. */
const profile = () => {
    const document = withBaseCv()
    return profileDocumentSchema.parse({
        ...document,
        employments: document.employments.map(employment => ({
            ...employment,
            fixedBullets: [
                'Mentored two juniors.',
            ],
        })),
        baseCv: {},
    })
}

const cv = (jobs: ParsedCv['jobs']): ParsedCv => ({
    ...emptyCv(),
    title: 'Senior Product Engineer (Example)',
    stackLine: 'TypeScript · React',
    summary: [
        'First.',
        'Second.',
    ],
    skillRows: [
        {
            label: 'Frontend',
            items: [
                'React',
            ],
        },
    ],
    jobs,
})

const acme = (bullets: string[]) => ({
    title: 'Senior Software Engineer',
    company: 'Acme Example Inc.',
    dates: 'Mar 2022 – Present',
    location: 'Remote',
    description: '',
    bullets,
})

describe('matchToProfile', () => {
    it('matches bullets to cases and fixed bullets, and proposes a case for the rest', () => {
        const result = matchToProfile(
            cv([
                acme([
                    'Moved payments to a queue, so no order is ever charged twice.',
                    'Mentored two juniors.',
                    'Rebuilt the checkout with server rendering, so it loads twice as fast.',
                    'Wrote the **React** onboarding guide for new engineers.',
                ]),
            ]),
            profile(),
        )
        expect(result.baseCv).toEqual({
            title: 'Senior Product Engineer (Example)',
            stackLine: 'TypeScript · React',
            summary: 'First.\n\nSecond.',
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
                    ],
                },
            ],
        })
        expect(result.cases.matched).toEqual([
            {
                caseId: 'c1',
                bulletsMatched: [
                    'Rebuilt the checkout with server rendering, so it loads twice as fast.',
                ],
                similarity: 1,
                sameText: true,
            },
            {
                caseId: 'c2',
                bulletsMatched: [
                    'Moved payments to a queue, so no order is ever charged twice.',
                ],
                similarity: 0.96,
                sameText: false,
            },
        ])
        expect(result.cases.proposed).toEqual([
            expect.objectContaining({
                id: 'acme-cv-1',
                employmentId: 'acme',
                title: 'Wrote the React onboarding guide for new engineers',
                technologies: [
                    'React',
                ],
                variants: {
                    full: 'Wrote the **React** onboarding guide for new engineers.',
                    compact: 'Wrote the **React** onboarding guide for new engineers.',
                    minimal: 'Wrote the **React** onboarding guide for new engineers.',
                },
                active: true,
            }),
        ])
        expect(result.warnings).toEqual([
            "1 bullets match a case with other words: the CV prints the case's own text, so check them.",
        ])
        // What comes back saves as it is, the proposed cases added.
        const saved = profileDocumentSchema.safeParse({
            ...profile(),
            cases: [
                ...profile().cases,
                ...result.cases.proposed,
            ],
            baseCv: result.baseCv,
        })
        expect(saved.success).toBe(true)
    })

    it('leaves out a job that is no employment of the profile, with a warning', () => {
        const result = matchToProfile(
            cv([
                {
                    ...acme([
                        'Did a thing.',
                    ]),
                    company: 'Globex Example',
                    title: 'Designer',
                    dates: 'Jan 2010 – Jan 2011',
                },
            ]),
            profile(),
        )
        expect(result.baseCv.employments).toEqual([])
        expect(result.warnings).toEqual([
            '"Designer | Globex Example" (Jan 2010 – Jan 2011) is not an employment of the profile: add it, then import again (1 bullets left out).',
        ])
    })

    it('finds an employment by its start month and title when the company is written differently', () => {
        const result = matchToProfile(
            cv([
                {
                    ...acme([]),
                    company: 'ACME Corp',
                },
            ]),
            profile(),
        )
        expect(result.baseCv.employments.map(entry => entry.employmentId)).toEqual([
            'acme',
        ])
    })
})

describe('similarity and dates', () => {
    it('scores word overlap, bold and punctuation aside', () => {
        expect(similarity('Moved **payments** to a queue.', 'moved payments to a queue')).toBe(1)
        expect(similarity('a b c d', 'a b x y')).toBe(0.5)
        expect(similarity('', 'a')).toBe(0)
    })

    it('reads the start month of printed dates', () => {
        expect(startMonth('Apr 2025 – Present')).toBe('2025-04')
        expect(startMonth('September 2019 - 2020')).toBe('2019-09')
        expect(startMonth('03/2021 – 04/2022')).toBe('2021-03')
        expect(startMonth('2020 – 2021')).toBeUndefined()
    })
})
