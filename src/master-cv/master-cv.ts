import type { ErrorDetail } from '../common/http/app-error.js'
import type { ProfileDocument } from '../profile/profile.schemas.js'
import { type CvDocument, cvDocumentSchema } from '../tex/cv-document.js'

/*
 * The master CV: the profile as it is, without a vacancy and without a model.
 * The base CV (`baseCv`, D-162) says what it prints: the title, the stack line,
 * the summary, the employments with their cases in order, the skill rows. A
 * part the base CV leaves empty comes from the profile: the headline and stack
 * line of the career, the summary paragraphs, the skill rows, and without base
 * CV employments the selection of before: all the experience (D-161), each
 * employment's general quota, one bullet per achievement group. A case always
 * prints its full variant, after the employment's fixed bullets.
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

/** The base CV's title, else the first target role's headline, else the profile's own. */
const cvHeadline = ({ baseCv, career }: ProfileDocument) =>
    baseCv.title || (career.targetRoles[0]?.headline ?? career.headline)

/** The base CV's summary as paragraphs: split at empty lines, each on one line. */
export const summaryParagraphs = (summary: string) =>
    summary
        .split(/\n\s*\n/)
        .map(paragraph => paragraph.replace(/\s+/g, ' ').trim())
        .filter(Boolean)

/** Whether the base CV picks the employments and cases (else the master CV's own selection). */
export const usesBaseCvSelection = (profile: ProfileDocument) => profile.baseCv.employments.length > 0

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
 * The employments the master CV prints, with the cases each one prints: the
 * base CV's, in its order, or without base CV employments the selection of
 * `selectedEmployments`.
 */
function printedEmployments(profile: ProfileDocument) {
    if (!usesBaseCvSelection(profile)) return selectedEmployments(profile)
    const cases = new Map(
        profile.cases.map(item => [
            item.id,
            item,
        ]),
    )
    return profile.baseCv.employments
        .flatMap(entry => {
            const index = profile.employments.findIndex(employment => employment.id === entry.employmentId)
            const employment = profile.employments[index]
            if (!employment) return []
            return [
                {
                    employment,
                    index,
                    cases: entry.caseIds.flatMap(id => {
                        const item = cases.get(id)
                        return item
                            ? [
                                  item,
                              ]
                            : []
                    }),
                },
            ]
        })
        .slice(0, LIMITS.jobs)
}

/**
 * The employments a general CV prints (by `order`, then by their place in the
 * profile) with the cases each one prints: active, in the profile's order, up
 * to the general quota's target, one per achievement group across the CV.
 */
function selectedEmployments(profile: ProfileDocument) {
    const usedGroups = new Set<string>()
    return profile.employments
        .map((employment, index) => ({
            employment,
            index,
        }))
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

/** Fixed bullets first, then the cases; `id` is what the tool names its measured blocks by. */
function jobBullets(profile: ProfileDocument, employment: Employment, employmentIndex: number, cases: Case[]) {
    return [
        ...employment.fixedBullets.map((text, position) => ({
            id: `fixed-${employmentIndex}-${position}`,
            caseId: null,
            text,
        })),
        ...cases.map(item => ({
            id: item.id.length <= LIMITS.bulletId ? item.id : `case-${profile.cases.indexOf(item)}`,
            caseId: item.id,
            text: item.variants.full,
        })),
    ].slice(0, LIMITS.bullets)
}

function cvJob(
    profile: ProfileDocument,
    employment: Employment,
    employmentIndex: number,
    cases: Case[],
): CvDocument['jobs'][number] {
    const bullets = jobBullets(profile, employment, employmentIndex, cases).map(({ id, text }) => ({
        id,
        text,
    }))
    return {
        title: employment.title,
        company: employment.company.name,
        dates: cvDates(employment.start, employment.end),
        location: employment.location,
        description: employment.company.description,
        bullets,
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
        stack: profile.baseCv.stackLine || profile.career.stackLine,
        links: cvLinks(profile),
        summary: (profile.baseCv.summary
            ? summaryParagraphs(profile.baseCv.summary)
            : profile.summary.map(item => item.full || item.compact).filter(Boolean)
        ).slice(0, LIMITS.summary),
        skills: (profile.baseCv.skillRows.length
            ? profile.baseCv.skillRows
            : profile.skills.map(row => ({
                  label: row.label,
                  items: row.items.map(item => item.name),
              }))
        )
            .map(row => ({
                label: row.label,
                items: row.items.slice(0, LIMITS.skillItems),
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
const cvSources = ({ baseCv }: ProfileDocument): Record<keyof CvDocument, string> => ({
    name: 'person.names',
    location: 'person.location',
    phoneDisplay: 'person.phone',
    phoneDigits: 'person.phone',
    headline: baseCv.title ? 'baseCv.title' : 'career',
    stack: baseCv.stackLine ? 'baseCv.stackLine' : 'career.stackLine',
    links: 'person.links',
    summary: baseCv.summary ? 'baseCv.summary' : 'summary',
    skills: baseCv.skillRows.length ? 'baseCv.skillRows' : 'skills',
    jobs: baseCv.employments.length ? 'baseCv.employments' : 'employments',
    education: 'education.degrees',
    languages: 'languages',
    pdf: 'career',
})

/**
 * What keeps a document from the PDF tool (its schema): each issue at the
 * profile section it comes from, with the CV field in the message. Empty when
 * the document can be sent.
 */
export function masterCvIssues(document: CvDocument, profile: ProfileDocument): ErrorDetail[] {
    const parsed = cvDocumentSchema.safeParse(document)
    if (parsed.success) return []
    const sources = cvSources(profile)
    return parsed.error.issues.map(issue => ({
        path: sources[String(issue.path[0] ?? '') as keyof CvDocument] ?? '',
        message: `CV ${issue.path.join('.') || 'document'}: ${issue.message}`,
        code: issue.code,
    }))
}

/** What the master CV prints, with the ids of its parts: the base CV preview. */
export type MasterCvPreview = {
    /** `baseCv`: the base CV picks the employments and cases; `profile`: the master CV's own selection. */
    selection: 'baseCv' | 'profile'
    title: string
    stackLine: string
    summary: string[]
    employments: {
        employmentId: string
        title: string
        company: string
        dates: string
        location: string
        description: string
        /** In print order; `caseId` null for a fixed bullet. */
        bullets: {
            caseId: string | null
            text: string
        }[]
    }[]
    skillRows: {
        label: string
        items: string[]
    }[]
    /** What keeps it from the PDF tool; empty when the PDF can be built. */
    issues: ErrorDetail[]
}

export function masterCvPreview(profile: ProfileDocument): MasterCvPreview {
    const document = buildMasterCv(profile)
    return {
        selection: usesBaseCvSelection(profile) ? 'baseCv' : 'profile',
        title: document.headline,
        stackLine: document.stack,
        summary: document.summary,
        employments: printedEmployments(profile).map(({ employment, index, cases }) => ({
            employmentId: employment.id,
            title: employment.title,
            company: employment.company.name,
            dates: cvDates(employment.start, employment.end),
            location: employment.location,
            description: employment.company.description,
            bullets: jobBullets(profile, employment, index, cases).map(({ caseId, text }) => ({
                caseId,
                text,
            })),
        })),
        skillRows: document.skills,
        issues: masterCvIssues(document, profile),
    }
}

/**
 * The base CV resolved against the profile, as the master CV prints it: the
 * person's own or, part by part, the fallbacks; every case whole. Where
 * tailoring to a vacancy starts (D-162).
 */
export function resolvedBaseCv(profile: ProfileDocument) {
    const document = buildMasterCv(profile)
    return {
        selection: usesBaseCvSelection(profile) ? ('baseCv' as const) : ('profile' as const),
        title: document.headline,
        stackLine: document.stack,
        summary: document.summary,
        employments: printedEmployments(profile).map(({ employment, cases }) => ({
            employmentId: employment.id,
            cases,
        })),
        skillRows: document.skills,
    }
}

/** The person as the CV and the materials read them: the English name and the contacts the CV prints. */
export function cvPerson(profile: ProfileDocument) {
    const { person } = profile
    return {
        name: cvName(profile),
        headline: cvHeadline(profile),
        names: person.names,
        signatures: person.signatures,
        ...(person.email
            ? {
                  email: person.email,
              }
            : {}),
        ...(person.phone
            ? {
                  phone: person.phone,
              }
            : {}),
        ...(person.telegram
            ? {
                  telegram: person.telegram,
              }
            : {}),
        location: person.location,
        links: person.links,
        citizenship: person.citizenship,
        residence: person.residence,
    }
}

/** What a base CV holds, by id: the master CV's employments, cases and skill rows. */
export type BaseCvContents = {
    employments: {
        id: string
        company: string
        title: string
        caseIds: string[]
    }[]
    caseIds: string[]
    skillRows: {
        label: string
        items: string[]
    }[]
}

/**
 * The parts of the base CV, picked by the same rules as `buildMasterCv`:
 * employments by order, active cases up to each one's general quota, one per
 * achievement group, skill rows.
 */
export function baseCvContents(profile: ProfileDocument): BaseCvContents {
    const employments = printedEmployments(profile).map(({ employment, cases }) => ({
        id: employment.id,
        company: employment.company.name,
        title: employment.title,
        caseIds: cases.map(item => item.id),
    }))
    return {
        employments,
        caseIds: employments.flatMap(employment => employment.caseIds),
        skillRows: buildMasterCv(profile).skills,
    }
}
