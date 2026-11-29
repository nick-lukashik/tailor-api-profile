#!/usr/bin/env node
// A stand-in for poppler's pdftotext (`-layout -enc UTF-8 - -`): a PDF on stdin
// gives the layout text of the invented CV; anything else, or a PDF that says
// "broken", exits 1 as pdftotext does.
import { readFileSync } from 'node:fs'

const chunks = []
for await (const chunk of process.stdin) chunks.push(chunk)
const input = Buffer.concat(chunks)
if (!input.subarray(0, 5).equals(Buffer.from('%PDF-')) || input.includes('broken')) process.exit(1)
process.stdout.write(readFileSync(new URL('./alex-example-cv.layout.txt', import.meta.url)))
