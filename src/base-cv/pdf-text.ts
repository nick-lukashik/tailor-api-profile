import { spawn } from 'node:child_process'
import { Inject, Injectable, Logger } from '@nestjs/common'
import type { ConfigType } from '@nestjs/config'
import { AppError } from '../common/http/app-error.js'
import { baseCvConfig } from '../config/config.js'

/** A PDF that takes longer to read is refused: the request budget is 10 s. */
export const PDFTOTEXT_TIMEOUT_MS = 5_000
/** More text than a CV has: the PDF is not one. */
const MAX_TEXT_BYTES = 1024 * 1024

/**
 * The text of a PDF through poppler's `pdftotext -layout`: the file goes in on
 * stdin and the text comes out on stdout, so nothing is written to disk (the
 * image's root filesystem is read-only).
 */
@Injectable()
export class PdfText {
    private readonly logger = new Logger(PdfText.name)

    constructor(@Inject(baseCvConfig.KEY) private readonly config: ConfigType<typeof baseCvConfig>) {}

    extract(pdf: Buffer): Promise<string> {
        return new Promise((resolve, reject) => {
            const child = spawn(
                this.config.pdftotextPath,
                [
                    '-layout',
                    '-enc',
                    'UTF-8',
                    '-',
                    '-',
                ],
                {
                    stdio: [
                        'pipe',
                        'pipe',
                        'ignore',
                    ],
                    timeout: PDFTOTEXT_TIMEOUT_MS,
                },
            )
            const chunks: Buffer[] = []
            let bytes = 0
            let tooLong = false
            child.stdout.on('data', (chunk: Buffer) => {
                bytes += chunk.length
                if (bytes > MAX_TEXT_BYTES) {
                    tooLong = true
                    child.kill()
                    return
                }
                chunks.push(chunk)
            })
            child.on('error', error => {
                this.logger.error(
                    {
                        err: error,
                    },
                    'pdftotext could not start',
                )
                reject(
                    new AppError('UNAVAILABLE', 'Reading PDFs is unavailable, retry later', undefined, {
                        retryAfterSec: 60,
                    }),
                )
            })
            child.on('close', (code, signal) => {
                if (tooLong) return reject(new AppError('UNPROCESSABLE', 'The PDF holds far more text than a CV'))
                if (signal) return reject(new AppError('UNPROCESSABLE', 'The PDF took too long to read'))
                if (code !== 0) return reject(new AppError('UNPROCESSABLE', 'The file is not a readable PDF'))
                resolve(Buffer.concat(chunks).toString('utf8'))
            })
            // A refused stdin (the process exited early) shows as its exit code.
            child.stdin.on('error', () => {})
            child.stdin.end(pdf)
        })
    }
}
