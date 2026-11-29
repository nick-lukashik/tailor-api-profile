import { z } from 'zod'
import { baseCvSchema, profileCaseSchema } from '../profile/profile.schemas.js'

/** The contract of the base CV routes; OpenAPI is generated from these schemas. */

/** The largest file `POST /profile/base-cv/import` reads. */
export const BASE_CV_FILE_LIMIT = 2 * 1024 * 1024

export const baseCvImportSchema = z
    .object({
        /** The structure read from the file, for `document.baseCv`; ids of proposed cases included. */
        baseCv: baseCvSchema,
        cases: z.object({
            /** Profile cases a bullet of the file stands for. */
            matched: z.array(
                z.object({
                    caseId: z.string(),
                    bulletsMatched: z.array(z.string()),
                    /** Word overlap of the bullet and the case's full text, 0..1. */
                    similarity: z.number().min(0).max(1),
                    /** The same words; else the CV prints the case's text, not the bullet's. */
                    sameText: z.boolean(),
                }),
            ),
            /** Bullets that match no case, as new cases to add to `document.cases`. */
            proposed: z.array(profileCaseSchema),
        }),
        /** What was not read or needs a look, for the person. */
        warnings: z.array(z.string()),
    })
    .meta({
        id: 'BaseCvImport',
    })

export const baseCvPreviewSchema = z
    .object({
        /** The profile version it is built from. */
        version: z.int().min(1),
        /** `baseCv`: the base CV picks employments and cases; `profile`: the master CV's own selection. */
        selection: z.enum([
            'baseCv',
            'profile',
        ]),
        title: z.string(),
        stackLine: z.string(),
        /** Paragraphs as printed, `**…**` highlighted. */
        summary: z.array(z.string()),
        employments: z.array(
            z.object({
                employmentId: z.string(),
                title: z.string(),
                company: z.string(),
                dates: z.string(),
                location: z.string(),
                description: z.string(),
                /** In print order; `caseId` null for a fixed bullet. */
                bullets: z.array(
                    z.object({
                        caseId: z.string().nullable(),
                        text: z.string(),
                    }),
                ),
            }),
        ),
        skillRows: z.array(
            z.object({
                label: z.string(),
                items: z.array(z.string()),
            }),
        ),
        /** What keeps it from the PDF tool, at the profile path; empty when `cv.pdf` can be built. */
        issues: z.array(
            z.object({
                path: z.string(),
                message: z.string(),
                code: z.string().optional(),
            }),
        ),
    })
    .meta({
        id: 'BaseCvPreview',
    })
export type BaseCvPreview = z.output<typeof baseCvPreviewSchema>
