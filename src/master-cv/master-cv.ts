import type { ErrorDetail } from '../common/http/app-error.js'
import type { ProfileDocument } from '../profile/profile.schemas.js'
import { type CvDocument, cvDocumentSchema } from '../tex/cv-document.js'

/*
 * The master CV: the profile as it is, without a vacancy and without a model.
 * Everything a general CV prints, in the profile's own words and order: no
 * AI-only parts, each employment's general quota, one bullet per achievement
 * group, the full variant of every case.
 */

type Employment = ProfileDocument['employments'][number]
type Case = ProfileDocument['cases'][number]

/** Limits of the template (`cvDocumentSchema`): counts are cut to them here. */
const LIMITS = {
    links: 8,
    summary: 2,
    skillRows: 14,
    skillItems: 40,
    jobs: 10,
    bullets: 20,
    bulletId: 40,
    education: 4,
    languages: 6,
    keywords: 200,
} as const

const MONTHS = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
]

/** `2024-03` → `Mar 2024`. */
function cvMonth(value: string) {
    const [year = '', month = ''] = value.split('-')
    return `${MONTHS[Number(month) - 1] ?? ''} ${year}`.trim()
}

/** `Mar 2022 – Present`, `Feb 2019 – Feb 2022`. */
export const cvDates = (start: string, end: string | null) => `${cvMonth(start)} – ${end ? cvMonth(end) : 'Present'}`

function educationDates(start?: string, end?: string) {
    if (start && end) return `${cvMonth(start)} – ${cvMonth(end)}`
    if (end) return cvMonth(end)
    return start ? `${cvMonth(start)} – Present` : ''
}

const LANGUAGE_LEVELS: Record<ProfileDocument['languages'][number]['level'], string> = {
    native: 'Native',
    c2: 'C2',
    c1: 'C1',
    b2: 'B2',
    b1: 'B1',
    a2: 'A2',
    a1: 'A1',
    none: '',
}

const joined = (parts: string[], separator: string) => parts.filter(Boolean).join(separator)

/** The name in English (CVs are English only), else the first one given. */
function cvName({ person }: ProfileDocument) {
    const name = person.names.find(item => item.locale === 'en') ?? person.names[0]
    return name ? `${name.firstName} ${name.lastName}`.trim() : ''
}

/** The first target role's headline, else the profile's own. */
const cvHeadline = ({ career }: ProfileDocument) => career.targetRoles[0]?.headline ?? career.headline

/** `Example City, Exampleland · UTC+4 · Remote`: the place, the time zone, and Remote for remote work. */
export function cvLocation({ city, country, timezone }: ProfileDocument['person']['location'], remote = false) {
    return joined(
        [
            joined(
                [
                    city,
                    country,
                ],
                ', ',
            ),
            timezone,
            remote ? 'Remote' : '',
        ],
        ' · ',
    )
}

/** `https://github.example.com/alex/` → `github.example.com/alex`. */
const linkText = (url: string) =>
    url
        .replace(/^(https?:\/\/(www\.)?|mailto:|tg:\/\/resolve\?domain=)/, '')
        .replace(/\/+$/, '')
        .slice(0, 120)

/** The links of the header; the e-mail goes first and Telegram last when no link has them. */
function cvLinks({ person }: ProfileDocument): CvDocument['links'] {
    const { email, telegram } = person
    const links = person.links.map(link => ({
        url: link.url,
        text: link.label || linkText(link.url),
    }))
    if (email && !person.links.some(link => link.url.startsWith('mailto:')))
        links.unshift({
            url: `mailto:${email}`,
            text: email,
        })
    if (telegram && !person.links.some(link => link.kind === 'telegram'))
        links.push({
            url: `https://t.me/${telegram}`,
            text: `t.me/${telegram}`,
        })
    return links.slice(0, LIMITS.links)
}

/**
 * The employments a general CV prints (by `order`, then by their place in the
 * profile) with the cases each one prints: active, in the profile's order, up
 * to the general quota's target, one per achievement group across the CV.
 */
function printedEmployments(profile: ProfileDocument, withAiOnly = false) {
    const usedGroups = new Set<string>()
    return profile.employments
        .map((employment, index) => ({
            employment,
            index,
        }))
        .filter(({ employment }) => withAiOnly || !employment.aiOnly)
        .sort((a, b) => a.employment.order - b.employment.order || a.index - b.index)
        .slice(0, LIMITS.jobs)
        .map(({ employment, index }) => {
            const quota = employment.quota?.general.target ?? Number.POSITIVE_INFINITY
            const cases: Case[] = []
            for (const item of profile.cases) {
                if (cases.length >= quota) break
                if (item.employmentId !== employment.id || !item.active) continue
                if (item.achievementGroup) {
                    if (usedGroups.has(item.achievementGroup)) continue
                    usedGroups.add(item.achievementGroup)
                }
                cases.push(item)
            }
            return {
                employment,
                index,
                cases,
            }
        })
}

function cvJob(
    profile: ProfileDocument,
    employment: Employment,
    employmentIndex: number,
    cases: Case[],
): CvDocument['jobs'][number] {
    // Fixed bullets first; ids are what the tool names its measured blocks by.
    const bullets = [
        ...employment.fixedBullets.map((text, position) => ({
            id: `fixed-${employmentIndex}-${position}`,
            text,
        })),
        ...cases.map(item => ({
            id: item.id.length <= LIMITS.bulletId ? item.id : `case-${profile.cases.indexOf(item)}`,
            text: item.variants.full,
        })),
    ]
    return {
        title: employment.title,
        company: employment.company.name,
        dates: cvDates(employment.start, employment.end),
        location: employment.location,
        description: employment.company.description,
        bullets: bullets.slice(0, LIMITS.bullets),
    }
}

/**
 * The master CV document for the PDF tool. Pure and deterministic; texts are
 * the profile's own, as written. Counts are cut to the template's limits; a
 * missing or too long value is left for `masterCvIssues` to report.
 */
export function buildMasterCv(profile: ProfileDocument): CvDocument {
    const { person, settings } = profile
    const headline = cvHeadline(profile)
    const phone = settings.cvShowPhone ? person.phone : undefined
    return {
        name: cvName(profile),
        location: settings.cvShowLocation
            ? cvLocation(person.location, profile.applicationFacts.workFormats.includes('remote'))
            : '',
        phoneDisplay: phone?.display ?? '',
        phoneDigits: phone?.e164 ?? '',
        headline,
        stack: profile.career.stackLine,
        links: cvLinks(profile),
        summary: profile.summary
            .filter(item => !item.aiOnly)
            .map(item => item.full || item.compact)
            .filter(Boolean)
            .slice(0, LIMITS.summary),
        skills: profile.skills
            .filter(row => !row.aiOnly)
            .map(row => ({
                label: row.label,
                items: row.items.map(item => item.name).slice(0, LIMITS.skillItems),
            }))
            .filter(row => row.items.length)
            .slice(0, LIMITS.skillRows),
        jobs: printedEmployments(profile).map(({ employment, index, cases }) =>
            cvJob(profile, employment, index, cases),
        ),
        education: profile.education.degrees.slice(0, LIMITS.education).map(degree => ({
            degree: joined(
                [
                    degree.degree,
                    degree.field,
                ],
                ' in ',
            ),
            school: degree.institution,
            dates: educationDates(degree.start, degree.end),
        })),
        languages: profile.languages
            .filter(language => language.level !== 'none')
            .slice(0, LIMITS.languages)
            .map(language => ({
                name: language.name,
                level: language.note || LANGUAGE_LEVELS[language.level],
            })),
        pdf: {
            title: '',
            subject: headline ? `${headline} CV` : '',
            keywords: [
                ...new Set(profile.skills.flatMap(row => row.items.filter(item => item.core).map(item => item.name))),
            ].slice(0, LIMITS.keywords),
        },
    }
}

/** Where in the profile each field of the CV comes from, for messages a person can act on. */
const PROFILE_SOURCE: Record<keyof CvDocument, string> = {
    name: 'person.names',
    location: 'person.location',
    phoneDisplay: 'person.phone',
    phoneDigits: 'person.phone',
    headline: 'career',
    stack: 'career.stackLine',
    links: 'person.links',
    summary: 'summary',
    skills: 'skills',
    jobs: 'employments',
    education: 'education.degrees',
    languages: 'languages',
    pdf: 'career',
}

/**
 * What keeps a document from the PDF tool (its schema): each issue at the
 * profile section it comes from, with the CV field in the message. Empty when
 * the document can be sent.
 */
export function masterCvIssues(document: CvDocument): ErrorDetail[] {
    const parsed = cvDocumentSchema.safeParse(document)
    if (parsed.success) return []
    return parsed.error.issues.map(issue => ({
        path: PROFILE_SOURCE[String(issue.path[0] ?? '') as keyof CvDocument] ?? '',
        message: `CV ${issue.path.join('.') || 'document'}: ${issue.message}`,
        code: issue.code,
    }))
}

/** What a base CV holds, by id: the master CV, or with `withAiOnly` the master CV with its AI-only parts (D-137). */
export type BaseCvContents = {
    withAiOnly: boolean
    employments: {
        id: string
        company: string
        title: string
        aiOnly: boolean
        caseIds: string[]
    }[]
    caseIds: string[]
    skillRows: {
        label: string
        aiOnly: boolean
        items: string[]
    }[]
}

/**
 * The parts of the base CV, picked by the same rules as `buildMasterCv`:
 * employments by order, active cases up to each one's general quota, one per
 * achievement group, skill rows. With `withAiOnly` the AI-only employments,
 * rows and cases are kept: the CV a vacancy with AI requirements gets.
 */
export function baseCvContents(profile: ProfileDocument, withAiOnly: boolean): BaseCvContents {
    const employments = printedEmployments(profile, withAiOnly).map(({ employment, cases }) => ({
        id: employment.id,
        company: employment.company.name,
        title: employment.title,
        aiOnly: employment.aiOnly,
        caseIds: cases.map(item => item.id),
    }))
    return {
        withAiOnly,
        employments,
        caseIds: employments.flatMap(employment => employment.caseIds),
        skillRows: profile.skills
            .filter(row => withAiOnly || !row.aiOnly)
            .map(row => ({
                label: row.label,
                aiOnly: row.aiOnly,
                items: row.items.map(item => item.name),
            })),
    }
}
