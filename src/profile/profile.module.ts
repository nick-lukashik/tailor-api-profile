import { Module } from '@nestjs/common'
import { ProfileController } from './profile.controller.js'
import { ProfileRepository } from './profile.repository.js'
import { ProfileService } from './profile.service.js'

/** The person's profile: the document, its versions and snapshots. */
@Module({
    controllers: [
        ProfileController,
    ],
    providers: [
        ProfileRepository,
        ProfileService,
    ],
    exports: [
        ProfileService,
    ],
})
export class ProfileModule {}
