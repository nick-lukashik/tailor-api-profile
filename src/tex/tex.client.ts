import { setTimeout as sleep } from 'node:timers/promises'
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common'
import type { ConfigType } from '@nestjs/config'
import { z } from 'zod'
import { HealthRegistry } from '../common/health/health.registry.js'
import { AppError, type ErrorDetail } from '../common/http/app-error.js'
import { Metrics } from '../common/metrics/metrics.js'
import { texConfig } from '../config/config.js'
import type { CvDocument, CvTemplate } from './cv-document.js'

/**
 * A whole render, retries included. The tool's own budget is 45 s per build
 * and 60 s per request, so its answer normally comes first; this is the last
 * resort. The route that waits for it has a longer request budget.
 */
export const TEX_RENDER_TIMEOUT_MS = 60_000

/**
 * Waits before another try when the tool is busy (429: both build slots
 * taken; a build takes a second or two) or does not answer (a pod restarting).
 * Three tries within about two seconds, then a 503: no queue here.
 */
export const TEX_RETRY_DELAYS_MS: readonly number[] = [
    700,
    1_500,
]

/** `retry-after` of the 503s, seconds: a busy tool frees a slot soon, a broken one does not. */
const RETRY_AFTER_SEC = {
    busy: 5,
    unreachable: 15,
    timeout: 30,
    failed: 60,
} as const

export type RenderRequest = {
    document: CvDocument
    template?: CvTemplate
    maxPages?: number
}

export type RenderedPdf = {
    body: ReadableStream<Uint8Array>
    /** Bytes, when the tool sent Content-Length. */
    length?: number
    pages?: number
    /** Fill of the last page, 0..1. */
    fill?: number
}

type Outcome = 'ok' | 'rejected' | keyof typeof RETRY_AFTER_SEC

const texErrorSchema = z.object({
    code: z.string(),
    message: z.string(),
    details: z
        .array(
            z.object({
                path: z.string(),
                message: z.string(),
            }),
        )
        .optional(),
})

const numberHeader = (value: string | null) => {
    const parsed = value === null ? Number.NaN : Number(value)
    return Number.isFinite(parsed) ? parsed : undefined
}

const unavailable = (message: string, reason: keyof typeof RETRY_AFTER_SEC, cause?: unknown) =>
    new AppError('UNAVAILABLE', message, undefined, {
        cause,
        retryAfterSec: RETRY_AFTER_SEC[reason],
    })

/** tailor-api-tex (internal, service token): a CV document → PDF. */
@Injectable()
export class TexClient implements OnModuleInit {
    private readonly logger = new Logger(TexClient.name)
    private readonly renders

    constructor(
        @Inject(texConfig.KEY) private readonly config: ConfigType<typeof texConfig>,
        private readonly health: HealthRegistry,
        metrics: Metrics,
    ) {
        this.renders = metrics.counter({
            name: 'tex_renders_total',
            help: 'Renders asked of the PDF tool by outcome; busy, unreachable, timeout and failed were answered 503.',
            labelNames: [
                'outcome',
            ],
        })
    }

    onModuleInit() {
        // Degradable: without the tool the profile is still read and saved; only the PDF answers 503.
        this.health.register(
            'tex',
            async () => {
                const response = await fetch(`${this.config.url}/health/ready`, {
                    signal: AbortSignal.timeout(1_500),
                })
                await response.body?.cancel()
                if (!response.ok) throw new Error(`the PDF tool answered ${response.status}`)
            },
            {
                required: false,
            },
        )
    }

    /**
     * The PDF as a stream. 422 when the document cannot be built (a TeX
     * error, too many pages, a value over a template limit). Everything a
     * later try may fix is a 503 with `retry-after`: the tool busy (after the
     * short retries) or unreachable, a build over its time, a failure on its
     * side. `signal` stops the wait, e.g. when the caller went away.
     */
    async render(request: RenderRequest, signal?: AbortSignal): Promise<RenderedPdf> {
        const deadline = AbortSignal.timeout(TEX_RENDER_TIMEOUT_MS)
        const stop = signal
            ? AbortSignal.any([
                  deadline,
                  signal,
              ])
            : deadline
        try {
            for (let attempt = 0; ; attempt += 1) {
                const retryIn = TEX_RETRY_DELAYS_MS[attempt]
                const result = await this.attempt(request, stop)
                if ('pdf' in result) {
                    this.count('ok')
                    return result.pdf
                }
                if (!result.retriable || retryIn === undefined) {
                    this.count(result.outcome)
                    throw result.error
                }
                await sleep(retryIn, undefined, {
                    signal: stop,
                })
            }
        } catch (error) {
            if (error instanceof AppError) throw error
            if (deadline.aborted) {
                this.count('timeout')
                throw unavailable('The CV took too long to build, retry later', 'timeout', error)
            }
            // The caller went away: nobody reads the answer.
            if (signal?.aborted) throw new AppError('UNAVAILABLE', 'The request was cancelled')
            throw error
        }
    }

    private count(outcome: Outcome) {
        this.renders.inc({
            outcome,
        })
    }

    /** One call: the PDF, or the error to answer with and whether another try may help. */
    private async attempt(
        request: RenderRequest,
        signal: AbortSignal,
    ): Promise<
        | {
              pdf: RenderedPdf
          }
        | {
              error: AppError
              retriable: boolean
              outcome: Outcome
          }
    > {
        let response: Response
        try {
            response = await fetch(`${this.config.url}/api/v1/cv/render`, {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${this.config.token}`,
                    'content-type': 'application/json',
                    accept: 'application/pdf',
                },
                body: JSON.stringify(request),
                signal,
            })
        } catch (error) {
            // The deadline or the caller: `render` tells which.
            if (signal.aborted) throw error
            this.logger.warn(
                {
                    err: error,
                },
                'PDF tool unreachable',
            )
            return {
                error: unavailable('The PDF tool is unavailable, retry later', 'unreachable', error),
                retriable: true,
                outcome: 'unreachable',
            }
        }
        if (response.ok && response.body)
            return {
                pdf: {
                    body: response.body,
                    length: numberHeader(response.headers.get('content-length')),
                    pages: numberHeader(response.headers.get('x-pdf-pages')),
                    fill: numberHeader(response.headers.get('x-pdf-fill')),
                },
            }
        const parsed = texErrorSchema.safeParse(await response.json().catch(() => undefined))
        const body = parsed.success ? parsed.data : undefined
        const details: ErrorDetail[] | undefined = body?.details
        switch (response.status) {
            // A TeX error (the log tail in details) or more pages than maxPages.
            case 422:
                return {
                    error: new AppError('UNPROCESSABLE', body?.message ?? 'The CV could not be built', details),
                    retriable: false,
                    outcome: 'rejected',
                }
            // The document broke a limit of the template (paths start with `document.`).
            case 400:
                return {
                    error: new AppError('UNPROCESSABLE', 'The profile does not fit the CV template', details),
                    retriable: false,
                    outcome: 'rejected',
                }
            case 429:
                return {
                    error: unavailable('The PDF tool is busy, retry in a few seconds', 'busy'),
                    retriable: true,
                    outcome: 'busy',
                }
            case 504:
                return {
                    error: unavailable('The CV took too long to build, retry later', 'timeout'),
                    retriable: false,
                    outcome: 'timeout',
                }
            default:
                // 401 (a wrong token), 5xx: nothing the person can fix.
                this.logger.warn(
                    {
                        status: response.status,
                        code: body?.code,
                    },
                    'PDF tool failed',
                )
                return {
                    error: unavailable('The PDF tool is unavailable, retry later', 'failed'),
                    retriable: false,
                    outcome: 'failed',
                }
        }
    }
}
