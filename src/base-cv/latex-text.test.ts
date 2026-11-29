import { describe, expect, it } from 'vitest'
import { latexParagraphs, latexToText, readGroups, stripComments } from './latex-text.js'

describe('latexToText', () => {
    it('prints escapes, dashes and quotes as text, bold as **…**', () => {
        expect(latexToText("Cut costs by \\hl{30\\%} -- R\\&D, ``fast'' t.me/alex\\_example~now")).toBe(
            'Cut costs by **30%** – R&D, "fast" t.me/alex_example now',
        )
    })

    it('keeps the text of links and unknown commands, drops colors and spacing', () => {
        expect(
            latexToText(
                '\\href{https://example.com}{example.com}\\hspace{4pt}\\textcolor{red}{red} \\emph{em} \\color{Muted}x',
            ),
        ).toBe('example.com red em x')
    })

    it('splits paragraphs at empty lines', () => {
        expect(latexParagraphs('One\nline.\n\n\\textbf{Two}.')).toEqual([
            'One line.',
            '**Two**.',
        ])
    })
})

describe('stripComments', () => {
    it('drops comments with their line break, keeps an escaped percent', () => {
        expect(stripComments('a % note\n  b 5\\% c%\nd')).toBe('a b 5\\% cd')
    })
})

describe('readGroups', () => {
    it('reads nested groups and stops when one is missing', () => {
        expect(readGroups(' {a{b}c} {\\}d}', 0, 2)?.groups).toEqual([
            'a{b}c',
            '\\}d',
        ])
        expect(readGroups('{a} b', 0, 2)).toBeUndefined()
    })
})
