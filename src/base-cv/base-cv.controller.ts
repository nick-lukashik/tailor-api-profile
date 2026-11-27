import { Controller, Get, HttpCode, HttpStatus, Post, UploadedFile, UseInterceptors } from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { ApiBody, ApiConsumes, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import type { AccessClaims } from '@nick-lukashik/auth'
import { Caller } from '@nick-lukashik/auth/nest'
import { TailorAccess } from '../access/access.guard.js'
import { ApiErrors } from '../common/openapi/openapi.js'
import { BASE_CV_FILE_LIMIT, baseCvImportSchema, baseCvPreviewSchema } from './base-cv.schemas.js'
import { BaseCvService, type UploadedCv } from './base-cv.service.js'

/** The base CV of the caller: read from a file, and the preview of what the master CV prints. */
@ApiTags('profile')
@Controller('profile/base-cv')
@TailorAccess()
export class BaseCvController {
    constructor(private readonly baseCv: BaseCvService) {}

    @Post('import')
    @HttpCode(HttpStatus.OK)
    @UseInterceptors(
        FileInterceptor('file', {
            limits: {
                fileSize: BASE_CV_FILE_LIMIT,
                files: 1,
                fields: 0,
                parts: 1,
            },
        }),
    )
    @ApiConsumes('multipart/form-data')
    @ApiBody({
        schema: {
            type: 'object',
            required: [
                'file',
            ],
            properties: {
                file: {
                    type: 'string',
                    format: 'binary',
                    description: 'The CV: a .tex of the Minimal violet family or a PDF with text, 2 MiB at most',
                },
            },
        },
    })
    @ApiOperation({
        summary: 'Read a CV file into a base CV, without saving: the structure, matched and proposed cases (D-179)',
        description:
            'A .tex is read by its commands, a PDF through `pdftotext -layout`; bullets are matched to the profile cases by text, unmatched ones are proposed as new cases. No model is called and nothing is saved: the person edits the result and saves it with `PUT /profile` (proposed cases into `cases`, the structure into `baseCv`). Before the first save of the profile everything is read but no employment matches. 413 over 2 MiB, 422 for a PDF that cannot be read.',
    })
    @ApiOkResponse({
        standardSchema: baseCvImportSchema,
    })
    @ApiErrors(400, 401, 403, 413, 422)
    import(@Caller() caller: AccessClaims, @UploadedFile() file: UploadedCv | undefined) {
        return this.baseCv.import(caller.userId, file)
    }

    @Get('preview')
    @ApiOperation({
        summary: 'What the master CV prints, as JSON: title, stack line, summary, employments with bullets, skill rows',
        description:
            'The base CV resolved against the profile (cases as their full text, after the fixed bullets), with the fallbacks of an empty base CV; `issues` lists what keeps it from the PDF. 404 before the first save.',
    })
    @ApiOkResponse({
        standardSchema: baseCvPreviewSchema,
    })
    @ApiErrors(401, 403, 404)
    preview(@Caller() caller: AccessClaims) {
        return this.baseCv.preview(caller.userId)
    }
}
