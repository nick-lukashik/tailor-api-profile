import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common'
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import { Internal } from '@nick-lukashik/auth/nest'
import { z } from 'zod'
import { notFound } from '../common/http/app-error.js'
import { ApiErrors } from '../common/openapi/openapi.js'
import { ProfileService } from '../profile/profile.service.js'
import { profileSchema } from '../profile/profile-api.schemas.js'
import { cvInput, cvInputSchema } from './cv-input.js'
import { baseCvContents } from './master-cv.js'

const userId = () =>
    new ParseUUIDPipe({
        exceptionFactory: () => notFound('Profile'),
    })

export const baseCvSchema = z
    .object({
        /** The profile version the contents come from. */
        version: z.int().min(1),
        employments: z.array(
            z.object({
                id: z.string(),
                company: z.string(),
                title: z.string(),
                caseIds: z.array(z.string()),
            }),
        ),
        caseIds: z.array(z.string()),
        skillRows: z.array(
            z.object({
                label: z.string(),
                items: z.array(z.string()),
            }),
        ),
    })
    .meta({
        id: 'BaseCvContents',
    })

/** For other Tailor services, with this service's token: a person's profile and what their base CV holds. */
@ApiTags('internal')
@Controller('internal/profiles')
@Internal()
export class InternalProfileController {
    constructor(private readonly profiles: ProfileService) {}

    /** Kept until tailor-api-generator reads `cv-input` only (5.5). */
    @Get(':userId')
    @ApiOperation({
        summary: "A person's current profile (service token); goes once the generator reads cv-input",
        deprecated: true,
    })
    @ApiOkResponse({
        standardSchema: profileSchema,
    })
    @ApiErrors(401, 404)
    get(@Param('userId', userId()) id: string) {
        return this.profiles.get(id)
    }

    @Get(':userId/cv-input')
    @ApiOperation({
        summary: "What matching, the CV and the materials read of a person's current profile (service token)",
        description:
            "The sections as the document has them, the person narrowed to what a CV and a form read, the base CV resolved (cases whole, in order; an empty base CV resolved to the master CV's selection) and the CV rules.",
    })
    @ApiOkResponse({
        standardSchema: cvInputSchema,
    })
    @ApiErrors(401, 404)
    async cvInput(@Param('userId', userId()) id: string) {
        const profile = await this.profiles.get(id)
        return cvInput(profile.version, profile.document)
    }

    /** Kept until tailor-api-generator reads `cv-input` only (5.5); then it goes, with `GET :userId`. */
    @Get(':userId/base-cv')
    @ApiOperation({
        summary:
            'What the base CV of the current profile holds, by id: employments, cases, skill rows (service token); goes once the generator reads cv-input',
        deprecated: true,
        description: 'The same selection as the master CV, all the experience (D-161).',
    })
    @ApiOkResponse({
        standardSchema: baseCvSchema,
    })
    @ApiErrors(401, 404)
    async baseCv(@Param('userId', userId()) id: string) {
        const profile = await this.profiles.get(id)
        return {
            version: profile.version,
            ...baseCvContents(profile.document),
        }
    }
}
