# AGENTS.md

`tailor-api-profile`: the service of Tailor that owns a person's profile document (versions, snapshots) and renders the master CV from it through the internal PDF tool `tailor-api-tex`. NestJS on the `nest-starter` template (`.template-version`): HTTP, config, logs, health, metrics, PostgreSQL (Drizzle). Applications, vacancies, generation, models and CV file storage belong to other services, not here. Redis, RabbitMQ and pg-boss are added only when a feature needs them, copied from `nest-example` ("Add a capability" in `README.md`). The human-facing description is `README.md`.

## Commands

- `pnpm install`: dependencies (Node 26, pnpm 12; versions pinned exactly). `@nick-lukashik/auth` comes from GitHub Packages (`.npmrc` names the scope only; the token is user-level).
- `pnpm infra:up` / `pnpm infra:down` / `pnpm infra:reset`: Postgres 18 from `compose.yaml`.
- `pnpm env:local`: `.env` from `.env.example`; `pnpm db:migrate`: build and migrations; `pnpm dev`: build, `tsc --watch` and `node --watch`.
- `pnpm verify`: lint + typecheck + build + test. It must be green before you hand work over; report the command and its actual result.
- `pnpm test:unit` (no Docker), `pnpm test:int` (Postgres in Testcontainers, or the database at `TEST_DATABASE_URL`; its tables are truncated). Tests only through `vitest run`, never watch.
- `pnpm db:generate --name <what_it_changes>`: an SQL migration from `src/db/schema.ts`; read the generated SQL.
- `pnpm format`: Biome with fixes.
- `pnpm openapi:write`: the committed `openapi.json` (the contract consumers generate their types from) from the code, no database; run it after any change to a route or a schema, `src/openapi/document.test.ts` fails until you do.

## Structure

- `src/main.ts`: entry point; `src/app.module.ts`: module wiring; `src/app.setup.ts`: HTTP setup (shared with the tests).
- `src/config/`: the Zod env schema (`env.ts`) and the `registerAs` groups (`config.ts`). Nothing else reads `process.env`.
- `src/common/`: infrastructure without business logic, from `nest-example`: `http` (errors, request id, cursors, validation), `database`, `health`, `metrics`, `logging`, `openapi`, `context` (AsyncLocalStorage). Change it in `nest-example` first, then copy it here. What differs here: the error codes `UNAUTHORIZED`, `FORBIDDEN`, `CONFLICT`, `UNPROCESSABLE`; `AppError` options `retryAfterSec` (the `retry-after` header) and `extra` (fields added to the body); a guard's 503 rendered as `UNAVAILABLE`; bearer auth in the OpenAPI document.
- `src/request-budget.ts`: `@RequestBudget(ms)`, a route's own whole-request budget instead of 10 s (only the master CV PDF).
- `src/access/`: `AccessGuard` behind `@SignedIn()` and `@TailorAccess()` (the `tailor` role), `GET /me`. `ACCESS_MODE=token` verifies id-api's access tokens with `@nick-lukashik/auth`; `ACCESS_MODE=open` (local stands and e2e, refused in production) asks for nothing and makes every caller `OPEN_USER_ID`. The person is always `@Caller().userId`.
- `src/profile/`: `profile.schemas.ts` (the document: 15 sections, the cross-checks and the default CV rules), `profile-api.schemas.ts` (the HTTP contract around it), `canonical-json.ts` (sorted keys, SHA-256), repository → service → controller.
- `src/master-cv/`: `master-cv.ts` (the profile and its base CV → the CV document and its preview, pure), `cv-file-name.ts`, the service and the `cv.pdf` route.
- `src/base-cv/`: the base CV import (D-179, no model): `tex-import.ts` and `latex-text.ts` (a `.tex` by its commands), `pdf-import.ts` (`pdftotext -layout` text by its layout) and `pdf-text.ts` (poppler, stdin to stdout), `matching.ts` (jobs to employments, bullets to cases), the routes `base-cv/import` and `base-cv/preview`. Tests use the invented CV in `test/fixtures/base-cv/`.
- `src/tex/`: `cv-document.ts` (a copy of the PDF tool's schema; keep them equal) and `tex.client.ts` (the render call, its retries, 503 mapping, health check and metric).
- `src/db/`: Drizzle schema, types, `migrate.ts` (Argo CD Sync-hook Job before the Deployment: `node dist/db/migrate.js`).
- `drizzle/`: SQL migrations and `meta/` (generated, never edited by hand).
- `test/`: integration tests and the harness (`harness.ts` starts the app in `token` mode with stand-ins for id-api, `identity.ts`, and the PDF tool, `tex.ts`); `fixtures/profile.ts` is an invented person. Unit tests sit next to the code (`*.test.ts`).
- `Dockerfile`, `.github/workflows/ci.yml`: the image and CI follow the [service runtime contract](https://github.com/nick-lukashik/.github/blob/master/docs/service-contract.md) (kind **api**); see "Deploy" in `README.md`.

## Conventions

- Code style is Biome's (`biome.json`): 4 spaces, single quotes, no `;`, lines up to 120 characters, objects and arrays always expanded, operators at the start of a wrapped line, `type` over `interface`, `string[]`, kebab-case file names. Run `pnpm format` after edits.
- ESM: relative imports end in `.js`. Injectable classes are imported as values, not `import type` (DI reads `emitDecoratorMetadata`). Non-classes go through a `Symbol` token (`DB`, `PG_POOL`).
- Controllers are thin: the schema on the parameter (`@Body({ schema })`, `@Query({ schema })`), a service call. SQL lives only in `*.repository.ts`.
- The contract is described by Zod schemas in `<feature>.schemas.ts` with `.meta({ id })`; OpenAPI (`/openapi.json`) is built from them. Responses through `@ApiOkResponse({ standardSchema })`, errors through `@ApiErrors(...)`.
- Errors: `throw new AppError(code, message, details?, options?)` or `notFound("Profile")`. Codes: `VALIDATION_FAILED` 400, `UNAUTHORIZED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT` 409 (a save on a stale `baseVersion`; the body adds `currentVersion`), `PAYLOAD_TOO_LARGE` 413, `UNPROCESSABLE` 422 (the profile does not make a CV), `RATE_LIMITED` 429 (once a rate limit is added), `INTERNAL` 500, `UNAVAILABLE` 503 (Postgres over a time budget or down: `ErrorFilter` maps it by SQLSTATE; id-api's keys unreachable; the PDF tool busy, slow or down, with `retry-after`), `TIMEOUT` 504 (the request budget). Only `ErrorFilter` builds the response body; stacks, SQL and internal messages never leave the service.
- Time budgets (service contract): request 10 s (65 s for `cv.pdf`, which waits for the PDF tool: at most 60 s with its retries), SQL statement 5 s, lock 2 s, idle in transaction 10 s, pool wait 2 s, migration lock wait 1 s (retried), body 1 MiB. They are set once (`DATABASE_TIMEOUTS`, `REQUEST_TIMEOUT_MS`, `BODY_LIMIT`); work that needs more goes to a job (pg-boss, see nest-example), not a longer budget.
- Degradation: readiness requires Postgres only. The PDF tool is a degradable check (`tex`, `required: false`) with the metric `tex_renders_total{outcome}`. A dependency added later registers a check with `health.register(name, check, { required })`; a degradable one (Redis, RabbitMQ) uses `required: false`, is reported as `degraded`, never blocks startup, and has a metric for its degraded state.
- Migrations: compatible with the code that is running (add → switch → remove, over separate releases), forward only, no long-locking DDL mixed into a feature migration, backfills as batched jobs ("Migrations" in `README.md`).
- A new environment variable: `src/config/env.ts` → a group in `src/config/config.ts` → `.env.example`. Secrets have no `.default()`.
- Capabilities: add Redis, RabbitMQ or pg-boss only when a feature of this service needs it, by copying it from `nest-example` with its tests ("Add a capability" in `README.md`), never a stub "for later". Which one: a job for this service's own background work, an event to tell other services, a consumer with the inbox to react to theirs; not event → own job when the handler can do the work in its transaction ("Which mechanism" in nest-example's README).
- Logs: pino JSON, only `Logger` from `@nestjs/common`; the object first, a constant message. Secrets, tokens and personal data are never logged.
- Times in the API are ISO strings in UTC. This service generates no ids: a profile is keyed by the person (`user_id`, the token's subject), a snapshot by person and version. Migrations use nothing PostgreSQL 18-only.
- The profile document: never rename or drop a field, and give a new field a default, so every stored document stays valid; ids of sections in OpenAPI (`.meta({ id })`) are unique. A change to `cvDocumentSchema` follows the PDF tool's, never leads it.
- Stateless (two pods at least): no queue or cache in memory. A save is one transaction that creates or updates the `profiles` row first, which serializes concurrent saves, then inserts the snapshot.
- Test and example data are invented (`Alex Example`, `example.com`); a real person's profile never goes into the repo.
- Runtime: the app listens on `PORT` (local default 4000; the image and the cluster use 3000), metrics on `METRICS_PORT` (9464). The image runs as uid `10001` with a read-only root filesystem: write nothing outside `/tmp`.
- English everywhere: code, comments (short and rare) and docs.
- No secrets, real IPs or e-mail addresses in files (examples use `example.com`).

## Library rules

Short rules for each library, checked against the installed versions. Read the relevant file before changing code in that area.

- `.claude/rules/nestjs.md`: NestJS 12, @nestjs/config, terminus, throttler, swagger (NestJS llms.txt).
- Redis, RabbitMQ and pg-boss rules come with the capability: `.claude/rules/{redis,rabbitmq,pg-boss}.md` of nest-example.
- `.claude/rules/zod.md`: Zod 4 (Zod llms.txt).
- `.claude/rules/drizzle.md`: Drizzle ORM 0.45 and drizzle-kit 0.31 (Drizzle llms.txt).
- `.claude/rules/pino.md`: pino 10 and nestjs-pino 5 (docs summary).
- `.claude/rules/prometheus.md`: @prometheus-io/client (docs summary).
- `.claude/rules/vitest.md`: Vitest 5 (Vitest llms.txt and its guide for AI agents).
- `.claude/rules/testcontainers.md`: Testcontainers for Node 12 (docs summary).
- `.claude/rules/biome.md`: Biome 2 (docs summary).
