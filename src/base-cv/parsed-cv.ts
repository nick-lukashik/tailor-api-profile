/** A CV as read from a file, before it is matched to the profile. */
export type ParsedCv = {
    name: string
    title: string
    stackLine: string
    summary: string[]
    skillRows: {
        label: string
        items: string[]
    }[]
    jobs: ParsedJob[]
    warnings: string[]
}

export type ParsedJob = {
    title: string
    company: string
    /** As printed: `Apr 2025 – Present`. */
    dates: string
    location: string
    description: string
    /** `**…**` marks bold where the source has it (a .tex), plain from a PDF. */
    bullets: string[]
}

export const emptyCv = (): ParsedCv => ({
    name: '',
    title: '',
    stackLine: '',
    summary: [],
    skillRows: [],
    jobs: [],
    warnings: [],
})

/** `React, Python (FastAPI, Django), SQL` → three items: commas inside brackets stay. */
export function splitItems(line: string): string[] {
    const items: string[] = []
    let depth = 0
    let current = ''
    for (const char of line) {
        if ('([{'.includes(char)) depth++
        if (')]}'.includes(char)) depth = Math.max(0, depth - 1)
        if ((char === ',' || char === ';') && depth === 0) {
            items.push(current)
            current = ''
            continue
        }
        current += char
    }
    items.push(current)
    return items.map(item => item.replace(/\s+/g, ' ').trim()).filter(Boolean)
}

/** Which kind of section a heading opens. */
export function sectionKind(heading: string): 'summary' | 'skills' | 'experience' | 'other' {
    const name = heading
        .toLowerCase()
        .replace(/[^a-z ]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    if (/^(summary|profile|about( me)?|professional summary|career summary|objective)$/.test(name)) return 'summary'
    if (/skills|technologies|tech stack|competencies|expertise/.test(name)) return 'skills'
    if (/experience|employment|work history|career history/.test(name)) return 'experience'
    return 'other'
}
