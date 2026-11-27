import type { ProfileCase, ProfileDocument } from '../profile/profile.schemas.js'
import { profileCaseSchema } from '../profile/profile.schemas.js'
import type { ParsedCv, ParsedJob } from './parsed-cv.js'

/*
 * A CV read from a file, matched to the profile by code (D-179): its jobs to
 * the profile's employments, its bullets to the cases by text similarity. A
 * bullet that matches no case becomes a proposed new case; nothing is saved.
 */

/** A bullet is that case from here on (word overlap, 0..1). */
export const CASE_MATCH = 0.6
/** A bullet is one of the employment's fixed bullets from here on. */
const FIXED_MATCH = 0.8

export type BaseCvImport = {
    baseCv: ProfileDocument['baseCv']
    cases: {
        matched: {
            caseId: string
            /** The CV's bullets this case stands for (one today). */
            bulletsMatched: string[]
            /** Word overlap of the bullet and the case's full text, 0..1. */
            similarity: number
            /** The same words: the PDF prints the case's text, so a differing bullet is worth a look. */
            sameText: boolean
        }[]
        proposed: ProfileCase[]
    }
    warnings: string[]
}

/** Lowercase words without bold marks and punctuation. */
export function words(text: string) {
    return text
        .replace(/\*\*/g, '')
        .toLowerCase()
        .replace(/[’']/g, '')
        .split(/[^\p{L}\p{N}+#]+/u)
        .filter(Boolean)
}

/** The Sørensen–Dice coefficient of the two texts' words (as multisets). */
export function similarity(a: string, b: string) {
    const left = words(a)
    const right = words(b)
    if (!left.length || !right.length) return 0
    const counts = new Map<string, number>()
    for (const word of left) counts.set(word, (counts.get(word) ?? 0) + 1)
    let shared = 0
    for (const word of right) {
        const count = counts.get(word) ?? 0
        if (count > 0) {
            shared++
            counts.set(word, count - 1)
        }
    }
    return (2 * shared) / (left.length + right.length)
}

const sameWords = (a: string, b: string) => words(a).join(' ') === words(b).join(' ')

const MONTHS = [
    'jan',
    'feb',
    'mar',
    'apr',
    'may',
    'jun',
    'jul',
    'aug',
    'sep',
    'oct',
    'nov',
    'dec',
]

/** `Apr 2025 – Present` → `2025-04`, the start month; undefined when it cannot be read. */
export function startMonth(dates: string) {
    const month = /([a-z]{3})[a-z]*\.?\s+(\d{4})/i.exec(dates)
    if (month) {
        const index = MONTHS.indexOf((month[1] ?? '').toLowerCase())
        if (index >= 0) return `${month[2]}-${String(index + 1).padStart(2, '0')}`
    }
    const numeric = /(\d{1,2})[./](\d{4})/.exec(dates)
    if (numeric) return `${numeric[2]}-${String(numeric[1]).padStart(2, '0')}`
    return undefined
}

type Employment = ProfileDocument['employments'][number]

/** The employment a CV job is: the same company, else the same start month and a like title. */
function employmentOf(job: ParsedJob, employments: Employment[], taken: Set<string>) {
    const free = employments.filter(employment => !taken.has(employment.id))
    const company = words(job.company).join(' ')
    const byName = company
        ? (free.find(employment => words(employment.company.name).join(' ') === company)
          ?? free.find(employment => {
              const name = words(employment.company.name).join(' ')
              return name.length > 2 && (company.includes(name) || name.includes(company))
          }))
        : undefined
    if (byName) return byName
    const start = startMonth(job.dates)
    return free.find(employment => start === employment.start && similarity(job.title, employment.title) >= 0.5)
}

/** A short title from a bullet: its first words, on a word boundary. */
function caseTitle(text: string) {
    const plain = text.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()
    if (plain.length <= 80) return plain.replace(/[.;,]$/, '')
    const cut = plain.slice(0, 80)
    return `${cut.slice(0, cut.lastIndexOf(' ') > 40 ? cut.lastIndexOf(' ') : 80).replace(/[.;,]$/, '')}…`
}

/** The profile's skills a text names (by name or alias), as the profile names them. */
function technologiesIn(text: string, profile: ProfileDocument) {
    const haystack = ` ${words(text).join(' ')} `
    const found = new Set<string>()
    for (const row of profile.skills)
        for (const item of row.items)
            for (const spelling of [
                item.name,
                ...item.aliases,
            ]) {
                const needle = words(spelling).join(' ')
                if (needle && haystack.includes(` ${needle} `)) found.add(item.name)
            }
    return [
        ...found,
    ].slice(0, 100)
}

/** `acme-cv-1`, `acme-cv-2`, …: ids not taken by a case yet. */
function newCaseId(employmentId: string, taken: Set<string>) {
    const base = `${employmentId.slice(0, 56)}-cv`
    for (let n = 1; ; n++) {
        const id = `${base}-${n}`
        if (!taken.has(id)) {
            taken.add(id)
            return id
        }
    }
}

export function matchToProfile(cv: ParsedCv, profile: ProfileDocument): BaseCvImport {
    const warnings = [
        ...cv.warnings,
    ]
    const takenEmployments = new Set<string>()
    const usedCases = new Set<string>()
    const caseIds = new Set(profile.cases.map(item => item.id))
    const matched: BaseCvImport['cases']['matched'] = []
    const proposed: ProfileCase[] = []
    const employments: ProfileDocument['baseCv']['employments'] = []

    for (const job of cv.jobs) {
        const employment = employmentOf(job, profile.employments, takenEmployments)
        if (!employment) {
            warnings.push(
                `"${[
                    job.title,
                    job.company,
                ]
                    .filter(Boolean)
                    .join(
                        ' | ',
                    )}" (${job.dates}) is not an employment of the profile: add it, then import again (${job.bullets.length} bullets left out).`,
            )
            continue
        }
        takenEmployments.add(employment.id)
        const fixed = new Set<number>()
        const bulletCase = new Map<number, ProfileCase>()
        const pairs: {
            bullet: number
            item: ProfileCase
            score: number
        }[] = []
        job.bullets.forEach((bullet, index) => {
            const fixedIndex = employment.fixedBullets.findIndex(text => similarity(bullet, text) >= FIXED_MATCH)
            if (fixedIndex >= 0) {
                fixed.add(index)
                return
            }
            for (const item of profile.cases) {
                if (item.employmentId !== employment.id || usedCases.has(item.id)) continue
                const score = similarity(bullet, item.variants.full)
                if (score >= CASE_MATCH)
                    pairs.push({
                        bullet: index,
                        item,
                        score,
                    })
            }
        })
        // The best pairs first: each bullet and each case once.
        pairs.sort((a, b) => b.score - a.score)
        for (const pair of pairs) {
            if (bulletCase.has(pair.bullet) || usedCases.has(pair.item.id)) continue
            bulletCase.set(pair.bullet, pair.item)
            usedCases.add(pair.item.id)
            const bullet = job.bullets[pair.bullet] ?? ''
            matched.push({
                caseId: pair.item.id,
                bulletsMatched: [
                    bullet,
                ],
                similarity: Math.round(pair.score * 100) / 100,
                sameText: sameWords(bullet, pair.item.variants.full),
            })
        }
        const ids: string[] = []
        job.bullets.forEach((bullet, index) => {
            if (fixed.has(index)) return
            const item = bulletCase.get(index)
            if (item) {
                ids.push(item.id)
                return
            }
            const text = bullet.slice(0, 5_000)
            const parsed = profileCaseSchema.safeParse({
                id: newCaseId(employment.id, caseIds),
                employmentId: employment.id,
                title: caseTitle(bullet),
                technologies: technologiesIn(bullet, profile),
                variants: {
                    full: text,
                    compact: text,
                    minimal: text,
                },
            })
            if (!parsed.success) {
                warnings.push(`A bullet of "${employment.company.name}" could not be made a case and was left out.`)
                return
            }
            proposed.push(parsed.data)
            ids.push(parsed.data.id)
        })
        employments.push({
            employmentId: employment.id,
            caseIds: ids,
        })
    }

    const differing = matched.filter(item => !item.sameText).length
    if (differing)
        warnings.push(
            `${differing} bullets match a case with other words: the CV prints the case's own text, so check them.`,
        )
    if (cv.summary.length > 2)
        warnings.push(`The summary has ${cv.summary.length} paragraphs; the CV prints the first two.`)
    if (employments.length > 10) warnings.push('More than 10 employments: the CV prints the first 10.')
    return {
        baseCv: {
            title: cv.title,
            stackLine: cv.stackLine,
            summary: cv.summary.join('\n\n'),
            employments,
            skillRows: cv.skillRows
                .filter(row => row.label && row.items.length)
                .map(row => ({
                    label: row.label.slice(0, 100),
                    items: row.items.map(item => item.slice(0, 100)).slice(0, 100),
                })),
        },
        cases: {
            matched,
            proposed,
        },
        warnings,
    }
}
