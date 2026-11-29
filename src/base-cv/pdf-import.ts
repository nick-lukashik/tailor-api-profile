import { emptyCv, type ParsedCv, type ParsedJob, sectionKind, splitItems } from './parsed-cv.js'

/*
 * The text of a PDF CV, as `pdftotext -layout` prints it, → its parts. The
 * layout keeps a line's columns apart with runs of spaces, so the header's
 * right side (the title, the stack line) and a job's dates are found by those
 * gaps; a wrapped line is indented, a bullet starts with a bullet sign.
 */

const GAP = /\s{3,}/
const BULLET = /^\s*[•●▪◦‣∙*–-]\s+/
const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?'
const DATE = `(?:${MONTH}\\s+\\d{4}|\\d{1,2}[./]\\d{4}|\\d{4})`
const DATES = new RegExp(`${DATE}\\s*(?:[–—-]|to)\\s*(?:present|current|now|today|${DATE})`, 'i')

/** A heading: a short line of capitals, `PROFESSIONAL EXPERIENCE`. */
const isHeading = (line: string) =>
    /^[A-Z][A-Z0-9 &/,'’-]{2,40}$/.test(line.trim()) && !/^[A-Z]{1,3}$/.test(line.trim())

const indented = (line: string) => /^\s/.test(line)

/** Wrapped lines back together: a line broken after a hyphen inside a word joins without a space. */
function joinLines(lines: string[]) {
    return lines
        .map(line => line.trim())
        .filter(Boolean)
        .reduce((text, line) => {
            if (!text) return line
            return /\p{L}-$/u.test(text) && /^\p{Ll}/u.test(line) ? `${text}${line}` : `${text} ${line}`
        }, '')
}

/** `Title | Company        Apr 2025 – Present · Remote`. */
function jobHeader(line: string): ParsedJob | undefined {
    const dates = DATES.exec(line)
    if (!dates) return undefined
    const left = line
        .slice(0, dates.index)
        .trim()
        .replace(/[·|,–-]\s*$/, '')
        .trim()
    const right = line
        .slice(dates.index + dates[0].length)
        .trim()
        .replace(/^[·|,–-]\s*/, '')
    const [title = '', ...company] = left.split(/\s+[|@]\s+|\s+at\s+|\s{3,}|\s+[–—]\s+/)
    return {
        title: title.trim(),
        company: company.join(' ').trim(),
        dates: dates[0].replace(/\s*[–—-]\s*/, ' – '),
        location: right,
        description: '',
        bullets: [],
    }
}

function summaryParagraphs(lines: string[]) {
    const kept = lines.map(line => line.trim())
    const width = Math.max(0, ...kept.map(line => line.length))
    const paragraphs: string[][] = [
        [],
    ]
    kept.forEach((line, index) => {
        if (!line) {
            if (paragraphs.at(-1)?.length) paragraphs.push([])
            return
        }
        paragraphs.at(-1)?.push(line)
        // A sentence ending a short line before a capital: the paragraph ends there.
        const nextLine = kept[index + 1] ?? ''
        if (/[.!?]$/.test(line) && /^\p{Lu}/u.test(nextLine) && line.length < width * 0.95) paragraphs.push([])
    })
    return paragraphs.map(joinLines).filter(Boolean)
}

function skillRows(lines: string[]) {
    const rows: {
        label: string
        text: string[]
    }[] = []
    for (const line of lines) {
        if (!line.trim()) continue
        const row = /^([^\s:][^:]{0,60}):\s*(.*)$/.exec(line.trim())
        if (row && !indented(line)) {
            rows.push({
                label: (row[1] ?? '').trim(),
                text: [
                    row[2] ?? '',
                ],
            })
            continue
        }
        rows.at(-1)?.text.push(line)
    }
    return rows.map(row => ({
        label: row.label,
        items: splitItems(joinLines(row.text)),
    }))
}

function experience(lines: string[], warnings: string[]) {
    const jobs: ParsedJob[] = []
    let bullet: string[] | undefined
    const closeBullet = () => {
        const job = jobs.at(-1)
        if (job && bullet?.length) job.bullets.push(joinLines(bullet))
        bullet = undefined
    }
    for (const line of lines) {
        if (!line.trim()) continue
        const header = BULLET.test(line) || indented(line) ? undefined : jobHeader(line)
        if (header) {
            closeBullet()
            jobs.push(header)
            continue
        }
        const job = jobs.at(-1)
        if (!job) continue
        if (BULLET.test(line)) {
            closeBullet()
            bullet = [
                line.replace(BULLET, ''),
            ]
            continue
        }
        if (bullet) {
            bullet.push(line)
            continue
        }
        if (!job.bullets.length) {
            job.description = joinLines([
                job.description,
                line,
            ])
            continue
        }
        warnings.push(`A line under "${job.company || job.title}" is not a bullet and was left out.`)
    }
    closeBullet()
    return jobs
}

export function parsePdfText(text: string): ParsedCv {
    const cv = emptyCv()
    const lines = text
        .replace(/\r/g, '')
        .replace(/\f/g, '\n')
        .split('\n')
        .map(line => line.trimEnd())
    const firstHeading = lines.findIndex(isHeading)
    const header = (firstHeading < 0 ? lines : lines.slice(0, firstHeading)).filter(line => line.trim())
    const [nameLine = '', secondLine = ''] = header
    const [name = '', title = ''] = nameLine.trim().split(GAP)
    cv.name = name
    cv.title = title
    const second = secondLine.trim().split(GAP)
    if (second.length > 1) cv.stackLine = second.at(-1) ?? ''

    const sections: {
        kind: ReturnType<typeof sectionKind>
        lines: string[]
    }[] = []
    lines.slice(Math.max(firstHeading, 0)).forEach(line => {
        if (firstHeading >= 0 && isHeading(line)) {
            sections.push({
                kind: sectionKind(line),
                lines: [],
            })
            return
        }
        sections.at(-1)?.lines.push(line)
    })
    for (const section of sections) {
        if (section.kind === 'summary' && !cv.summary.length) cv.summary = summaryParagraphs(section.lines)
        if (section.kind === 'skills' && !cv.skillRows.length) cv.skillRows = skillRows(section.lines)
        if (section.kind === 'experience') cv.jobs.push(...experience(section.lines, cv.warnings))
    }
    if (!lines.some(line => line.trim())) cv.warnings.push('The PDF has no text: a scan cannot be read.')
    else {
        if (!cv.jobs.length) cv.warnings.push('No employments found: no line with dates under an experience heading.')
        if (!cv.skillRows.length)
            cv.warnings.push('No skill rows found: no "Label: items" lines under a skills heading.')
        if (!cv.title) cv.warnings.push('No title found: the first line has no title at its right.')
    }
    return cv
}
