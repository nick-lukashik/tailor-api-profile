import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Put } from '@nestjs/common'
import { ApiConflictResponse, ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger'
import type { AccessClaims } from '@nick-lukashik/auth'
import { Caller } from '@nick-lukashik/auth/nest'
import { TailorAccess } from '../access/access.guard.js'
import { ApiErrors } from '../common/openapi/openapi.js'
import { profileJsonSchema } from './profile.schemas.js'
import { ProfileService } from './profile.service.js'
import {
    profileConflictSchema,
    profileSchema,
    profileVersionListSchema,
    profileVersionSchema,
    type SaveAnswer,
    type SaveProfile,
    saveAnswerSchema,
    savedAnswerSchema,
    savedProfileSchema,
    saveProfileSchema,
} from './profile-api.schemas.js'

/** The caller's profile, read and written whole, and its saved versions. */
@ApiTags('profile')
@Controller('profile')
@TailorAccess()
export class ProfileController {
    private readonly jsonSchema = profileJsonSchema()

    constructor(private readonly profiles: ProfileService) {}

    @Get()
    @ApiOperation({
        summary: 'The profile document and its version; 404 before the first save',
    })
    @ApiOkResponse({
        standardSchema: profileSchema,
    })
    @ApiErrors(401, 403, 404)
    get(@Caller() caller: AccessClaims) {
        return this.profiles.get(caller.userId)
    }

    @Put()
    @ApiOperation({
        summary:
            'Replace the whole document: version + 1 and a snapshot. With `baseVersion`, only on top of that version',
        description:
            'Every field of `document` has a default, so `{}` is a valid, empty profile; the exact schema of what is accepted is `GET /profile/schema`. `ProfileDocument` here is the stored shape, with every default filled. Unknown fields are refused.',
    })
    @ApiOkResponse({
        standardSchema: savedProfileSchema,
    })
    @ApiConflictResponse({
        description: '`baseVersion` is not the current version (CONFLICT); nothing was saved',
        standardSchema: profileConflictSchema,
    })
    @ApiErrors(400, 401, 403, 413)
    save(
        @Caller() caller: AccessClaims,
        @Body({
            schema: saveProfileSchema,
        })
        body: SaveProfile,
    ) {
        return this.profiles.save(caller.userId, body)
    }

    @Post('answers')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'Keep an answer in the answers bank: replace the one with its id, or add it; a new version',
        description: '404 before the first save; 409 when `baseVersion` is given and is not the current version.',
    })
    @ApiOkResponse({
        standardSchema: savedAnswerSchema,
    })
    @ApiErrors(400, 401, 403, 404, 409)
    saveAnswer(
        @Caller() caller: AccessClaims,
        @Body({
            schema: saveAnswerSchema,
        })
        body: SaveAnswer,
    ) {
        return this.profiles.saveAnswer(caller.userId, body)
    }

    @Get('versions')
    @ApiOperation({
        summary: 'The saved versions, newest first, without the documents (at most 100)',
    })
    @ApiOkResponse({
        standardSchema: profileVersionListSchema,
    })
    @ApiErrors(401, 403)
    versions(@Caller() caller: AccessClaims) {
        return this.profiles.versions(caller.userId)
    }

    @Get('versions/:version')
    @ApiOperation({
        summary: 'One saved version with its document, as it was saved',
    })
    @ApiParam({
        name: 'version',
        schema: {
            type: 'integer',
            minimum: 1,
        },
    })
    @ApiOkResponse({
        standardSchema: profileVersionSchema,
    })
    @ApiErrors(401, 403, 404)
    version(@Caller() caller: AccessClaims, @Param('version') version: string) {
        return this.profiles.version(caller.userId, version)
    }

    @Get('schema')
    @ApiOperation({
        summary: 'JSON Schema (draft 2020-12) of the document PUT accepts, for editors',
    })
    @ApiOkResponse({
        description: 'A JSON Schema document',
        schema: {
            type: 'object',
            additionalProperties: true,
        },
    })
    @ApiErrors(401, 403)
    schema() {
        return this.jsonSchema
    }
}
