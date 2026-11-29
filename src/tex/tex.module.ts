import { Module } from '@nestjs/common'
import { TexClient } from './tex.client.js'

/** tailor-api-tex, the internal PDF tool (TEX_URL, TEX_TOKEN). */
@Module({
    providers: [
        TexClient,
    ],
    exports: [
        TexClient,
    ],
})
export class TexModule {}
