import { latexParagraphs, latexToText, readGroup, readGroups, stripComments } from './latex-text.js'
import { emptyCv, type ParsedCv, sectionKind, splitItems } from './parsed-cv.js'

/** The commands of the template family read here, in the order they appear. */
const COMMANDS = /\\(cvheader|cvsection|section\*?|cvsummary|cvskill|cvjob|item|begin|end)(?![A-Za-z])/g

/** The document's body: what `\begin{document}` and `\end{document}` hold, or all of it. */
function body(tex: string) {
    const start = tex.indexOf('\\begin{document}')
    const from = start < 0 ? 0 : start + '\\begin{document}'.length
    const end = tex.indexOf('\\end{document}', from)
    return tex.slice(from, end < 0 ? undefined : end)
}

/**
 * A CV in LaTeX → its parts, by the commands of the "Minimal violet" family
 * (the template tailor-api-tex builds from): `\cvheader`, `\cvsection` (or
 * `\section`), `\cvsummary`, `\cvskill`, `\cvjob` with `\item` bullets. A
 * section with plain text and no `\cvsummary` still gives the summary.
 */
export function parseTexCv(tex: string): ParsedCv {
    const source = stripComments(body(tex))
    const cv = emptyCv()
    let section: ReturnType<typeof sectionKind> = 'other'
    let sectionStart = 0
    const closeSection = (at: number) => {
        if (section === 'summary' && !cv.summary.length) cv.summary = latexParagraphs(source.slice(sectionStart, at))
    }
    const matches = [
        ...source.matchAll(COMMANDS),
    ]
    matches.forEach((match, index) => {
        const name = match[1] ?? ''
        const after = match.index + match[0].length
        const next = matches[index + 1]?.index ?? source.length
        switch (name) {
            case 'cvheader': {
                const read = readGroups(source, after, 6)
                if (!read) return
                const [person = '', , , , headline = '', stack = ''] = read.groups
                cv.name = latexToText(person)
                cv.title = latexToText(headline)
                cv.stackLine = latexToText(stack)
                return
            }
            case 'cvsection':
            case 'section':
            case 'section*': {
                closeSection(match.index)
                const group = readGroup(source, after)
                section = sectionKind(latexToText(group?.content ?? ''))
                sectionStart = group?.end ?? after
                return
            }
            case 'cvsummary': {
                const read = readGroups(source, after, 2)
                if (read) cv.summary = read.groups.map(latexToText).filter(Boolean)
                return
            }
            case 'cvskill': {
                const read = readGroups(source, after, 2)
                if (!read) return
                const [label = '', items = ''] = read.groups
                cv.skillRows.push({
                    label: latexToText(label).replace(/:$/, ''),
                    items: splitItems(latexToText(items)),
                })
                return
            }
            case 'cvjob': {
                const read = readGroups(source, after, 5)
                if (!read) return
                const [title = '', company = '', dates = '', location = '', description = ''] =
                    read.groups.map(latexToText)
                cv.jobs.push({
                    title,
                    company,
                    dates,
                    location,
                    description,
                    bullets: [],
                })
                return
            }
            case 'item': {
                const job = cv.jobs.at(-1)
                if (!job || section !== 'experience') return
                let from = after
                // `\item[label]`: the label is not the bullet's text.
                if (/^\s*\[/.test(source.slice(from))) from = source.indexOf(']', from) + 1
                const text = latexToText(source.slice(from, next))
                if (text) job.bullets.push(text)
                return
            }
            default:
                return
        }
    })
    closeSection(source.length)
    if (!cv.jobs.length) cv.warnings.push('No employments found: the file has no \\cvjob entries.')
    if (!cv.skillRows.length) cv.warnings.push('No skill rows found: the file has no \\cvskill lines.')
    if (!cv.title) cv.warnings.push('No title found: the file has no \\cvheader.')
    return cv
}
