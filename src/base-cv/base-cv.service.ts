import { Injectable } from '@nestjs/common'
import { AppError } from '../common/http/app-error.js'
import { masterCvPreview } from '../master-cv/master-cv.js'
import { type ProfileDocument, profileDocumentSchema } from '../profile/profile.schemas.js'
import { ProfileService } from '../profile/profile.service.js'
import type { BaseCvPreview } from './base-cv.schemas.js'
import { type BaseCvImport, matchToProfile } from './matching.js'
import { parsePdfText } from './pdf-import.js'
import { PdfText } from './pdf-text.js'
import { parseTexCv } from './tex-import.js'

/** The uploaded file, as multer hands it over (memory storage). */
export type UploadedCv = {
    originalname: string
    size: number
    buffer: Buffer
}

const invalidFile = (message: string) =>
    new AppError('VALIDATION_FAILED', message, [
        {
            path: 'file',
            message,
            code: 'invalid_file',
        },
    ])

/** `.pdf` by its first bytes, `.tex` by its name or its commands. */
function kindOf(file: UploadedCv): 'pdf' | 'tex' {
    if (file.buffer.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf'
    const name = file.originalname.toLowerCase()
    if (name.endsWith('.pdf')) throw invalidFile('The file is named .pdf but is not a PDF')
    const head = file.buffer.subarray(0, 64 * 1024).toString('utf8')
    if (head.includes('\u0000')) throw invalidFile('The file is neither a PDF nor a .tex')
    if (name.endsWith('.tex') || /\\(documentclass|begin\{document\}|cvjob|section)/.test(head)) return 'tex'
    throw invalidFile('The file is neither a PDF nor a .tex')
}

/** The base CV from a file (D-179, no model) and the preview of what the master CV prints. */
@Injectable()
export class BaseCvService {
    constructor(
        private readonly profiles: ProfileService,
        private readonly pdfText: PdfText,
    ) {}

    /** The person's document, or an empty one before the first save: a CV can be read before the profile is. */
    private async document(userId: string): Promise<ProfileDocument> {
        try {
            return (await this.profiles.get(userId)).document
        } catch (error) {
            if (error instanceof AppError && error.code === 'NOT_FOUND') return profileDocumentSchema.parse({})
            throw error
        }
    }

    async import(userId: string, file: UploadedCv | undefined): Promise<BaseCvImport> {
        if (!file?.size) throw invalidFile('Send one .tex or .pdf file in the form field "file"')
        const kind = kindOf(file)
        const parsed =
            kind === 'pdf'
                ? parsePdfText(await this.pdfText.extract(file.buffer))
                : parseTexCv(file.buffer.toString('utf8'))
        return matchToProfile(parsed, await this.document(userId))
    }

    async preview(userId: string): Promise<BaseCvPreview> {
        const profile = await this.profiles.get(userId)
        return {
            version: profile.version,
            ...masterCvPreview(profile.document),
        }
    }
}
