import { Module } from '@nestjs/common'
import { ProfileModule } from '../profile/profile.module.js'
import { BaseCvController } from './base-cv.controller.js'
import { BaseCvService } from './base-cv.service.js'
import { PdfText } from './pdf-text.js'

/** `POST /profile/base-cv/import` (a CV file → a base CV, nothing saved) and `GET /profile/base-cv/preview`. */
@Module({
    imports: [
        ProfileModule,
    ],
    controllers: [
        BaseCvController,
    ],
    providers: [
        BaseCvService,
        PdfText,
    ],
})
export class BaseCvModule {}
