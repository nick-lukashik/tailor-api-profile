import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common'
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import { Internal } from '@nick-lukashik/auth/nest'
import { z } from 'zod'
import { notFound } from '../common/http/app-error.js'
import { ApiErrors } from '../common/openapi/openapi.js'
import { ProfileService } from '../profile/profile.service.js'
import { profileSchema } from '../profile/profile-api.schemas.js'
import { baseCvContents } from './master-cv.js'

const userId = () =>
    new ParseUUIDPipe({
        exceptionFactory: () => notFound('Profile'),
    })

export const baseCvQuerySchema = z.object({
    /** `true`: the base CV with its AI-only parts, as a vacancy with AI requirements gets it (D-137). */
    withAiOnly: z
        .enum([
            'true',
            'false',
        ])
        .default('false'),
})

export const baseCvSchema = z
    .object({
        /** The profile version the contents come from. */
        version: z.int().min(1),
        withAiOnly: z.boolean(),
        employments: z.array(
            z.object({
                id: z.string(),
                company: z.string(),
                title: z.string(),
                aiOnly: z.boolean(),
                caseIds: z.array(z.string()),
            }),
        ),
        caseIds: z.array(z.string()),
        skillRows: z.array(
            z.object({
                label: z.string(),
                aiOnly: z.boolean(),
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

    @Get(':userId')
    @ApiOperation({
        summary: "A person's current profile (service token)",
    })
    @ApiOkResponse({
        standardSchema: profileSchema,
    })
    @ApiErrors(401, 404)
    get(@Param('userId', userId()) id: string) {
        return this.profiles.get(id)
    }

    @Get(':userId/base-cv')
    @ApiOperation({
        summary: 'What the base CV of the current profile holds, by id: employments, cases, skill rows (service token)',
        description:
            'The same selection as the master CV. `withAiOnly=true` keeps the AI-only employments, cases and rows (D-137: the CV of a vacancy with AI requirements).',
    })
    @ApiOkResponse({
        standardSchema: baseCvSchema,
    })
    @ApiErrors(400, 401, 404)
    async baseCv(
        @Param('userId', userId()) id: string,
        @Query({
            schema: baseCvQuerySchema,
        })
        query: z.output<typeof baseCvQuerySchema>,
    ) {
        const profile = await this.profiles.get(id)
        return {
            version: profile.version,
            ...baseCvContents(profile.document, query.withAiOnly === 'true'),
        }
    }
}
