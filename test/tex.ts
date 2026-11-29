import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'

export const TEX_TEST_TOKEN = 'test-tex-token-0123456789abcdef0123456789'

/** A few bytes that start like a PDF: the stand-in builds nothing. */
export const TEST_PDF = Buffer.from('%PDF-1.4\n% a stand-in build\n%%EOF\n', 'latin1')

export type TexCall = {
    path: string | undefined
    authorization: string | undefined
    body: {
        document: Record<string, unknown>
        template: string
        maxPages: number
    }
}

export type TexAnswer = (req: IncomingMessage, res: ServerResponse) => void

/** An answer in the PDF tool's error format. */
export const texError =
    (status: number, code: string, message: string, details?: unknown): TexAnswer =>
    (_req, res) => {
        res.writeHead(status, {
            'content-type': 'application/json',
        })
        res.end(
            JSON.stringify({
                code,
                message,
                ...(details
                    ? {
                          details,
                      }
                    : {}),
                requestId: 'tex-request',
            }),
        )
    }

const pdf: TexAnswer = (_req, res) => {
    res.writeHead(200, {
        'content-type': 'application/pdf',
        'content-length': String(TEST_PDF.length),
        'x-pdf-pages': '1',
        'x-pdf-fill': '0.42',
    })
    res.end(TEST_PDF)
}

/**
 * A stand-in for tailor-api-tex: records each render and answers with the
 * queued answers first (`next`), then with `answer` (a small PDF by default).
 * Its readiness follows `ready`.
 */
export async function startTex() {
    const calls: TexCall[] = []
    const queue: TexAnswer[] = []
    let answer = pdf
    let ready = true
    const server: Server = createServer(async (req, res) => {
        if (req.url === '/health/ready') {
            res.writeHead(ready ? 200 : 503).end('{}')
            return
        }
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(chunk as Buffer)
        calls.push({
            path: req.url,
            authorization: req.headers.authorization,
            body: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'),
        })
        ;(queue.shift() ?? answer)(req, res)
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('no address')
    return {
        url: `http://127.0.0.1:${address.port}`,
        calls,
        /** Every render from now on. */
        answer: (always: TexAnswer) => {
            answer = always
        },
        /** The next renders, one each, before `answer` again. */
        next: (...answers: TexAnswer[]) => {
            queue.push(...answers)
        },
        ready: (value: boolean) => {
            ready = value
        },
        reset: () => {
            calls.length = 0
            queue.length = 0
            answer = pdf
            ready = true
        },
        close: () => new Promise<void>(resolve => server.close(() => resolve())),
    }
}
export type FakeTex = Awaited<ReturnType<typeof startTex>>
