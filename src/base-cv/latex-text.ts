/*
 * Just enough LaTeX to read a CV's text: comments, brace groups, the escapes
 * and the few commands a CV template uses. Not a TeX engine: an unknown command
 * keeps the text of its first argument.
 */

/** `%` to the end of the line (and the line break, as TeX does), unless escaped. */
export function stripComments(tex: string) {
    return tex.replace(/(?<!\\)((?:\\\\)*)%[^\n]*\n?[ \t]*/g, '$1')
}

/** The brace group at `from` (spaces before it skipped): its inside and the index after it, or undefined. */
export function readGroup(
    source: string,
    from: number,
):
    | {
          content: string
          end: number
      }
    | undefined {
    let start = from
    while (start < source.length && /\s/.test(source[start] ?? '')) start++
    if (source[start] !== '{') return undefined
    let depth = 0
    for (let at = start; at < source.length; at++) {
        const char = source[at]
        if (char === '\\') {
            at++
            continue
        }
        if (char === '{') depth++
        else if (char === '}') {
            depth--
            if (depth === 0)
                return {
                    content: source.slice(start + 1, at),
                    end: at + 1,
                }
        }
    }
    return undefined
}

/** `count` groups in a row from `from`; undefined when one is missing. */
export function readGroups(source: string, from: number, count: number) {
    const groups: string[] = []
    let at = from
    for (let index = 0; index < count; index++) {
        const group = readGroup(source, at)
        if (!group) return undefined
        groups.push(group.content)
        at = group.end
    }
    return {
        groups,
        end: at,
    }
}

const ESCAPES: Record<string, string> = {
    '%': '%',
    '&': '&',
    _: '_',
    '#': '#',
    $: '$',
    '{': '{',
    '}': '}',
    ',': ' ',
    ' ': ' ',
    ';': ' ',
    '\\': ' ',
    '-': '',
    '/': '',
}

const SYMBOLS: Record<string, string> = {
    textbullet: '•',
    textendash: '–',
    textemdash: '—',
    ldots: '…',
    dots: '…',
    textasciitilde: '~',
    textbackslash: '\\',
    textbar: '|',
    textperiodcentered: '·',
    cdot: '·',
    LaTeX: 'LaTeX',
    TeX: 'TeX',
    linksep: ' · ',
    newline: ' ',
    par: '\n\n',
    hfill: ' ',
    quad: ' ',
}

/** Commands whose argument is printed bold: `**…**` in the profile. */
const BOLD = new Set([
    'hl',
    'textbf',
])

/** Commands with arguments that print nothing but a space (spacing) or nothing at all (colors, sizes). */
const SPACING = new Set([
    'hspace',
    'vspace',
])
const SILENT: Record<string, number> = {
    color: 1,
    hspace: 1,
    vspace: 1,
    fontsize: 2,
    setlength: 2,
    hypersetup: 1,
    label: 1,
}

/** Commands whose last argument is the text: `\href{url}{text}`, `\textcolor{c}{text}`. */
const LAST_OF: Record<string, number> = {
    href: 2,
    cvlink: 2,
    textcolor: 2,
}

function render(source: string): string {
    let out = ''
    let at = 0
    while (at < source.length) {
        const char = source[at] ?? ''
        if (char === '\\') {
            const name = /^[A-Za-z]+\*?/.exec(source.slice(at + 1))?.[0]
            if (!name) {
                const next = source[at + 1] ?? ''
                out += ESCAPES[next] ?? next
                at += 2
                continue
            }
            at += 1 + name.length
            const bare = name.replace(/\*$/, '')
            if (BOLD.has(bare)) {
                const group = readGroup(source, at)
                if (group) {
                    out += `**${render(group.content).trim()}**`
                    at = group.end
                }
                continue
            }
            if (bare in SILENT) {
                if (SPACING.has(bare)) out += ' '
                at = readGroups(source, at, SILENT[bare] ?? 1)?.end ?? at
                continue
            }
            if (bare in LAST_OF) {
                const read = readGroups(source, at, LAST_OF[bare] ?? 1)
                if (read) {
                    out += render(read.groups.at(-1) ?? '')
                    at = read.end
                }
                continue
            }
            if (bare === 'url') {
                const group = readGroup(source, at)
                if (group) {
                    out += group.content
                    at = group.end
                }
                continue
            }
            if (bare in SYMBOLS) {
                out += SYMBOLS[bare]
                // A control word eats the spaces after it; `{}` ends it.
                if (source.startsWith('{}', at)) at += 2
                else if (!/^\s/.test(SYMBOLS[bare] ?? '')) while (source[at] === ' ') at++
                continue
            }
            // Unknown: the text of its first argument, if any.
            const group = readGroup(source, at)
            if (group && source.slice(at, group.end).trimStart().startsWith('{')) {
                out += render(group.content)
                at = group.end
            }
            continue
        }
        if (char === '{' || char === '}') {
            at++
            continue
        }
        if (char === '~') {
            out += ' '
            at++
            continue
        }
        if (source.startsWith('---', at)) {
            out += '—'
            at += 3
            continue
        }
        if (source.startsWith('--', at)) {
            out += '–'
            at += 2
            continue
        }
        if (source.startsWith('``', at) || source.startsWith("''", at)) {
            out += '"'
            at += 2
            continue
        }
        out += char
        at++
    }
    return out
}

/** The printed text of a piece of LaTeX, on one line; bold as `**…**`. */
export function latexToText(source: string) {
    return render(source)
        .replace(/\s+/g, ' ')
        .replace(/\*\*\s*\*\*/g, '')
        .trim()
}

/** Paragraphs of a piece of LaTeX (an empty line or `\par` between them). */
export function latexParagraphs(source: string) {
    return render(source)
        .split(/\n\s*\n/)
        .map(paragraph => paragraph.replace(/\s+/g, ' ').trim())
        .filter(Boolean)
}
