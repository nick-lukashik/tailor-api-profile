import { z } from 'zod'
import {
    answersSchema,
    applicationFactsSchema,
    careerSchema,
    casesSchema,
    cvRulesSchema,
    educationSchema,
    employmentsSchema,
    languagesSchema,
    type ProfileDocument,
    personSchema,
    profileCaseSchema,
    settingsSchema,
    skillsSchema,
    storySchema,
    summarySchema,
    voiceSchema,
} from '../profile/profile.schemas.js'
import { cvPerson, resolvedBaseCv } from './master-cv.js'

/**
 * What tailor-api-generator reads of a profile (5.5, D-174): matching, the CV
 * and the materials take it from here and nowhere else. The sections keep the
 * document's shapes (the same OpenAPI components); the person is narrowed to
 * what a CV and a form read, and the base CV comes resolved.
 */
export const cvInputSchema = z
    .object({
        /** The profile version this is; a CV records it. */
        profileVersion: z.int().min(1),
        person: z.object({
            /** The English name as the CV prints it. */
            name: z.string(),
            /** The title of the master CV: the base CV's, else the career's. */
            headline: z.string(),
            names: personSchema.shape.names,
            signatures: personSchema.shape.signatures,
            email: personSchema.shape.email,
            phone: personSchema.shape.phone,
            telegram: personSchema.shape.telegram,
            location: personSchema.shape.location,
            links: personSchema.shape.links,
            citizenship: personSchema.shape.citizenship,
            residence: personSchema.shape.residence,
        }),
        career: careerSchema,
        employments: employmentsSchema,
        cases: casesSchema,
        skills: skillsSchema,
        education: educationSchema,
        languages: languagesSchema,
        summary: summarySchema,
        story: storySchema,
        /** The base CV as the master CV prints it: the person's, or part by part the fallbacks; cases whole. */
        baseCv: z.object({
            /** `baseCv`: the person picked employments and cases; `profile`: the master CV's own selection. */
            selection: z.enum([
                'baseCv',
                'profile',
            ]),
            title: z.string(),
            stackLine: z.string(),
            /** Paragraphs, `**…**` highlighted. */
            summary: z.array(z.string()),
            /** In CV order, each with its cases in bullet order (after the employment's fixed bullets). */
            employments: z.array(
                z.object({
                    employmentId: z.string(),
                    cases: z.array(profileCaseSchema),
                }),
            ),
            skillRows: z.array(
                z.object({
                    label: z.string(),
                    items: z.array(z.string()),
                }),
            ),
        }),
        cvRules: cvRulesSchema,
        settings: settingsSchema,
        answers: answersSchema,
        voice: voiceSchema,
        applicationFacts: applicationFactsSchema,
    })
    .meta({
        id: 'CvInput',
    })
export type CvInput = z.output<typeof cvInputSchema>

export function cvInput(profileVersion: number, profile: ProfileDocument): CvInput {
    return {
        profileVersion,
        person: cvPerson(profile),
        career: profile.career,
        employments: profile.employments,
        cases: profile.cases,
        skills: profile.skills,
        education: profile.education,
        languages: profile.languages,
        summary: profile.summary,
        story: profile.story,
        baseCv: resolvedBaseCv(profile),
        cvRules: profile.cvRules,
        settings: profile.settings,
        answers: profile.answers,
        voice: profile.voice,
        applicationFacts: profile.applicationFacts,
    }
}
