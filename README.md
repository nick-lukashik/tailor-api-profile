# tailor-api-profile

A service of Tailor (a CV per vacancy) that does one thing: it owns a person's **profile document** and renders the **master CV** from it. The profile is one strict JSON document of 13 sections (person, career, employments, cases, skills, education, languages, summary, story, application facts, answers, voice, settings), saved whole; every save is a new version with an unchangeable snapshot. The master CV is that profile as a PDF, without a vacancy and without a model, built on request by the internal PDF tool `tailor-api-tex`.

Applications, vacancies, generation, models and the storage of CV files are not here. Built from [`nest-starter`](https://github.com/nick-lukashik/nest-starter) (`.template-version`): NestJS 12, Zod 4, Drizzle on PostgreSQL, pino, Prometheus metrics, Vitest, Biome. Access tokens are checked with `@nick-lukashik/auth`.

## Getting started

```sh
pnpm install         # @nick-lukashik/auth comes from GitHub Packages (a user-level token, packages README)
pnpm infra:up        # Postgres :5432 (app/app)
pnpm env:local       # .env from .env.example: the open access mode, the PDF tool on :4100
pnpm db:migrate      # build + Drizzle migrations
pnpm dev             # http://localhost:4000, metrics http://localhost:9464/metrics
```

The PDF needs `tailor-api-tex` at `TEX_URL` with the same token as `TEX_TOKEN`; without it everything else works and `GET /api/v1/profile/cv.pdf` answers 503.

```sh
pnpm verify          # lint + typecheck + build + test (Postgres: Docker, or TEST_DATABASE_URL)
pnpm test:unit       # no database
pnpm test:int        # Postgres in Testcontainers, or the one at TEST_DATABASE_URL
pnpm start           # node dist/main.js after pnpm build
pnpm infra:down      # stop; pnpm infra:reset stops and deletes the data
```

Swagger UI: `/docs` (except with `NODE_ENV=production`), document: `/openapi.json`.

## Environment

Validated at start (`src/config/env.ts`); a bad or missing value stops the process. Secrets have no default.

| Variable                                                                                                | Default                                        | What                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                                                          | none (secret)                                  | PostgreSQL of this service                                                                                                                  |
| `DATABASE_POOL_MAX`                                                                                     | `10`                                           | pool size per pod                                                                                                                           |
| `TEX_URL`                                                                                               | `http://tailor-api-tex.prod.svc`               | the PDF tool                                                                                                                                |
| `TEX_TOKEN`                                                                                             | none (secret)                                  | its `INTERNAL_API_TOKEN`, 32+ characters                                                                                                    |
| `INTERNAL_API_TOKEN`                                                                                    | none (secret)                                  | the token other Tailor services send to `/api/v1/internal/*` (tailor-api-generator), 32+ characters                                         |
| `ACCESS_MODE`                                                                                           | `token`                                        | `token`: access tokens of id-api; `open`: no token, everyone is one local person (local stands and e2e; refused with `NODE_ENV=production`) |
| `ID_JWKS_URL`                                                                                           | `http://id-api.prod.svc/.well-known/jwks.json` | id-api's keys (`token` mode)                                                                                                                |
| `TOKEN_ISSUER`, `TOKEN_AUDIENCE`                                                                        | the platform's                                 | `iss` and `aud` an access token must carry                                                                                                  |
| `NODE_ENV`, `PORT`, `LOG_LEVEL`, `APP_VERSION`, `METRICS_PORT`, `TRUST_PROXY_HOPS`, `SHUTDOWN_DELAY_MS` | as in nest-starter                             | `PORT` 4000 locally, 3000 in the image; `METRICS_PORT` 9464, 0 turns it off                                                                 |

## API

Prefix `/api`, version in the URI. The `x-request-id` header is accepted (if well-formed) or generated, and returned; `x-app-version` is `APP_VERSION`. CORS is off: browsers reach the API only through the web app's server.

The person is the subject of the access token (`Authorization: Bearer`, from id-api). Every profile route needs the `tailor` role: 401 without a valid token, 403 without the role, 503 while id-api's keys cannot be fetched. In the open mode nothing is asked and every caller is the person `00000000-0000-7000-8000-000000000001`.

| Method and path                                                                                    | Response                                                                                                                                                                                                                                                        |
| -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/me`                                                                                   | `{ userId, allowed }`: who the caller is and whether they have the `tailor` role. Any signed-in person                                                                                                                                                          |
| `GET /api/v1/profile`                                                                              | `{ version, updatedAt, document }`; 404 before the first save                                                                                                                                                                                                   |
| `PUT /api/v1/profile` `{ document, baseVersion? }`                                                 | saves the whole document as version + 1 with a snapshot: `{ version, sha256, updatedAt }`. `baseVersion` (0: no profile yet) given and not the current version: 409 with `currentVersion`, nothing saved. Without it the save always wins                       |
| `GET /api/v1/profile/versions`                                                                     | newest first, at most 100: `[{ version, sha256, createdAt }]`                                                                                                                                                                                                   |
| `GET /api/v1/profile/versions/:version`                                                            | `{ version, createdAt, document }` as it was saved; 404 if absent                                                                                                                                                                                               |
| `POST /api/v1/profile/answers` `{ id?, questionClass, locale, text, short?, tags?, baseVersion? }` | keeps an answer in the answers bank (an answer the person kept from a form, through tailor-api-gateway): replaces the one with its `id`, else adds it with a new id from the class; a new version; 404 before the first save, 409 for a stale `baseVersion`     |
| `GET /api/v1/profile/schema`                                                                       | JSON Schema (draft 2020-12) of the document `PUT` accepts                                                                                                                                                                                                       |
| `GET /api/v1/profile/cv.pdf`                                                                       | the master CV of the current profile: `application/pdf`, `content-disposition: inline; filename="<First>-<Last>-<Role>-CV.pdf"`. 404 without a profile, 422 when the profile does not make a CV, 503 with `retry-after` when the PDF tool is busy, slow or down |
| `GET /api/v1/internal/profiles/:userId`                                                            | service token (`Authorization: Bearer <INTERNAL_API_TOKEN>`): a person's current profile, as `GET /profile`                                                                                                                                                     |
| `GET /api/v1/internal/profiles/:userId/base-cv?withAiOnly=`                                        | service token: what the base CV holds by id (employments, cases, skill rows), picked as the master CV picks them; `withAiOnly=true` keeps the AI-only parts (D-137)                                                                                             |
| `GET /health/live`, `GET /health/ready`                                                            | ready: 503 without Postgres; the PDF tool is reported (`degraded`), not required                                                                                                                                                                                |
| `GET /openapi.json`, `GET /docs`                                                                   | OpenAPI from the Zod schemas                                                                                                                                                                                                                                    |

Error body: `{ code, message, details?: { path, message, code }[], requestId }`; a detail's `code` is machine-readable: Zod's issue code (`invalid_type`, `too_big`, `too_small`, `invalid_format`, `unrecognized_keys`, …) or the cross-check's (`duplicate_id`, `unknown_employment`, `unknown_project`) with `code` one of `VALIDATION_FAILED` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `CONFLICT` (409, plus `currentVersion`), `PAYLOAD_TOO_LARGE` (413, body over 1 MiB), `UNPROCESSABLE` (422), `RATE_LIMITED` (429), `INTERNAL` (500), `UNAVAILABLE` (503: Postgres, id-api's keys or the PDF tool; retry later), `TIMEOUT` (504: the request exceeded its budget; a write may still have been applied).

### The document

`src/profile/profile.schemas.ts` is the contract: 13 sections, every field with a default, so `{}` is a valid, empty profile. Unknown fields are refused. What one section cannot see is checked across them: ids are unique (employments, an employment's projects, cases, summary paragraphs, personal facts, answers, voice templates), and a case points at an existing employment and, if it names a project, at a project of that employment. A validation error is a 400 whose `details[].path` is the JSON path in the request body (`document.cases.0.employmentId`).

What is stored is the validated document with defaults filled; `sha256` is the SHA-256 of its canonical JSON (object keys sorted at every level, `src/profile/canonical-json.ts`). `GET /profile` returns the stored document in today's schema (a field added since gets its default); a version is returned exactly as saved. Fields are never renamed or dropped.

### The master CV

`src/master-cv/master-cv.ts` builds the document for the PDF tool, deterministically and in the profile's own words: the English name, the first target role's headline, the header per `settings.cvShowLocation` and `cvShowPhone`, the summary and skill rows that are not AI-only, the employments that are not AI-only by `order`, and for each its fixed bullets and then its active cases in the profile's order, up to the general quota's target, one per achievement group, each in its `full` variant. The page limit is `settings.maxPages`. Before any build the document is checked against the tool's limits; what is missing or too long is a 422 that names the profile section.

The build is synchronous. The tool builds two PDFs at once and refuses more with 429: the client tries three times within about two seconds, then answers 503 with `retry-after`. There is no queue. The route has its own request budget of 65 s, above the tool's 60 s.

## Database

This service owns its database; migrations are in `drizzle/` (generated from `src/db/schema.ts`). They use no PostgreSQL 18-only feature.

| Table               | What                                                                                                                                         |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `profiles`          | the current profile: `user_id` (primary key, the token's subject), `version`, `document` (jsonb), `sha256`, `updated_at`. One row per person |
| `profile_snapshots` | every saved version, never changed: `user_id`, `version` (primary key together), `document`, `sha256`, `created_at`                          |

A save is one transaction: the row of `profiles` is created or updated (which also serializes concurrent saves), then the snapshot is inserted.

## Add a capability

Redis, RabbitMQ (outbox/inbox) and pg-boss are not here. When a feature needs one, copy it from [`nest-example`](https://github.com/nick-lukashik/nest-example) with its tests, as "Add a capability" in the nest-starter README describes. Do not add one "for later".

## Time budgets

A dependency that hangs fails the request fast instead of filling the pool (service contract, "Time budgets"):

| Budget                               | Value                      | Where                                                                                               | When exceeded                                                                                           |
| ------------------------------------ | -------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Whole request                        | 10 s; 65 s for `cv.pdf`    | `RouteBudgetInterceptor` and `@RequestBudget` (`src/request-budget.ts`)                             | 504 `TIMEOUT`; `http_server_request_timeouts_total`                                                     |
| One render by the PDF tool           | 60 s, retries included     | `TEX_RENDER_TIMEOUT_MS` (`src/tex/tex.client.ts`)                                                   | 503 `UNAVAILABLE` with `retry-after`; `tex_renders_total{outcome}`                                      |
| SQL statement                        | 5 s                        | `statement_timeout`, a startup parameter of every pool connection (`DATABASE_TIMEOUTS`)             | 503 `UNAVAILABLE`                                                                                       |
| Waiting for a lock                   | 2 s                        | `lock_timeout` (row and table locks, e.g. a migration's `ALTER TABLE`)                              | 503 `UNAVAILABLE`                                                                                       |
| Transaction idle without a statement | 10 s                       | `idle_in_transaction_session_timeout`: the server ends a leaked transaction                         | the connection is closed and replaced                                                                   |
| Waiting for a pool connection        | 2 s                        | `connectionTimeoutMillis`; the pool is bounded by `DATABASE_POOL_MAX` (10)                          | 503 `UNAVAILABLE` ("Database is busy")                                                                  |
| Request body                         | 1 MiB                      | the JSON and urlencoded body parsers (`BODY_LIMIT` in `src/app.setup.ts`), also chunked             | 413 `PAYLOAD_TOO_LARGE`                                                                                 |
| Migration waiting for a lock         | 1 s per run, up to 10 runs | `lock_timeout` of the migration connection (`MIGRATION_LOCKS` in `src/common/database/database.ts`) | the run is rolled back and repeated after 1–10 s; after about 1 min the Job fails and the rollout stops |

503s from Postgres are logged with the reason only (never the SQL) and counted in `http_server_database_failures_total{reason}`; `db_pool_connections{state=total|idle|waiting}` shows the pool. Postgres also has a 6 s client reply deadline: a connection whose server never replies is closed and removed from the pool. Readiness (`/health/ready`) requires Postgres; the PDF tool is a degradable check (`required: false`): without it the profile is still read and saved.

## Migrations

`node dist/db/migrate.js` runs in the migrate Job before the new pods, while the old pods keep serving. So:

- **Compatible with the running code.** The old version runs during the Job, during the rollout and after a rollback. Add first (a column, a table, an index), switch the code in the next release, remove the old in the release after that. Never rename or drop in the same release that stops using it.
- **Forward only.** There are no down migrations; a rollback in gitops brings back the old image, which works with the new schema because of the rule above.
- **Short locks.** A DDL statement waiting for a lock holds up every later query on that table. The migration connection waits at most 1 s, below the app's 2 s, so the app's queries get through; the run (one transaction for every pending migration) is then rolled back and repeated, up to 10 times (`MIGRATION_LOCKS`, each retry logged). Once a statement holds its lock, it holds it until the end: a rewrite of a big table or an index on it is planned on its own, not mixed into a feature migration.
- **Data in batches.** Backfilling existing rows is a job, in batches, not an `UPDATE` of the whole table in the migration.

## Docker

```sh
# @nick-lukashik/auth needs the GitHub Packages token: the user-level ~/.npmrc as the secret `npmrc`
docker build --secret id=npmrc,src=$HOME/.npmrc --build-arg APP_VERSION=$(git rev-parse HEAD) -t tailor-api-profile .
pnpm infra:up
# as in Kubernetes: read-only root filesystem, no capabilities, uid 10001
docker run --rm --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  --user 10001:10001 --network tailor-api-profile_default -p 4000:3000 -p 9464:9464 \
  -e DATABASE_URL=postgres://app:app@postgres:5432/app -e TEX_TOKEN="$TEX_TOKEN" tailor-api-profile
# migrations from the same image
docker run --rm --read-only --tmpfs /tmp --user 10001:10001 --network tailor-api-profile_default \
  -e DATABASE_URL=postgres://app:app@postgres:5432/app tailor-api-profile node dist/db/migrate.js
```

- Base `node:26.13.1-trixie-slim`. Stages: `deps` (pnpm from `packageManager`) → `build` (`dist/`) and `prod-deps` (`node_modules` without dev dependencies) → `runtime`.
- `APP_VERSION` is the only build arg: nothing environment-specific is baked in, so one image runs on stage and prod.
- App files are owned by root, the app runs as uid `10001` and writes nothing: a read-only root filesystem works, only `/tmp` is writable.
- `PORT` is 3000 in the image (the local default without it is 4000), metrics on `METRICS_PORT` 9464. `HEALTHCHECK` polls `/health/ready` for `docker run`; Kubernetes ignores it and uses its probes.
- `node dist/main.js` is PID 1. On `SIGTERM`: readiness answers 503 for `SHUTDOWN_DELAY_MS` (0 by default; the pod's `preStop` sleep drains the load balancer), then HTTP and the pool close. A hard deadline in `main.ts` exits with an error after 25 s, before Kubernetes kills the pod at 30 s.
- Behind an ingress set `TRUST_PROXY_HOPS=1`, or client IPs are the proxy's.

## CI

`.github/workflows/ci.yml` calls the org reusable workflows from `nick-lukashik/.github` by the moving major tag `@v1`, never `@master`:

- job `ci`: `build.yml@v1.1.0` with `kind: api`, `services: postgres` and `github-packages: true` (the token for `@nick-lukashik/auth`, passed to the image build as the secret `npmrc`). It starts a Postgres service container, exports it as `TEST_DATABASE_URL`, runs `pnpm verify` and builds the image with `APP_VERSION=<full SHA>`; on `master` it pushes the image to GHCR and outputs its digest. A change to docs only (`docs/`, `.claude/`, `*.md` at the root) skips all of it. The required check is `ci / verify`.
- job `deploy`: on `master`, when an image was pushed: `deploy-pr.yml@v1` opens the gitops PR with the new digest. Secrets are passed explicitly, never `secrets: inherit`.

`test/global-setup.ts` uses `TEST_DATABASE_URL` when it is set, else starts Postgres in Testcontainers. Plain `DATABASE_URL` is never used, because the tests truncate tables.

## Deploy

The image follows the [service runtime contract](https://github.com/nick-lukashik/.github/blob/master/docs/service-contract.md) (kind **api**); it is the source of truth for everything below.

- Image: `ghcr.io/nick-lukashik/<repo-name>`, tags `sha-<7 chars>` and the full SHA, deployed by digest only. The same image goes to stage and then to prod.
- gitops: `apps/tailor-api-profile/prod/kustomization.yaml` includes `components/service`, `components/api` and `components/internal` (no route: only the web's server calls it), and has one `images:` entry `ghcr.io/nick-lukashik/tailor-api-profile` with a `digest`. The deploy PR changes only that digest.
- Config through `envFrom`: non-secret values (`LOG_LEVEL`, `TRUST_PROXY_HOPS`, `DATABASE_POOL_MAX`) in the ConfigMap `tailor-api-profile-config`; `DATABASE_URL` and `TEX_TOKEN` in the SealedSecret `tailor-api-profile-secrets`. `TEX_TOKEN` is the same value as `INTERNAL_API_TOKEN` of `tailor-api-tex`. Everything else has its production value as the default. `ACCESS_MODE` stays unset (`token`).
- Callers: `tailor-web` is listed in `patches` of this folder's NetworkPolicy. This service calls `tailor-api-tex` and id-api (its JWKS), so its pods carry the label `nick-lukashik.com/api-client: "true"` and both list it as a caller.
- Migrations: `components/api` runs `node dist/db/migrate.js` as an Argo CD `Sync`-hook Job in wave 0 with the same image, config and secrets: after the secrets (wave -1), before the Deployment (wave 1), so a failed migration stops the rollout. See "Migrations" for the rules a migration follows.
- Probes on the `http` port: `/health/live` (the process answers) and `/health/ready` (503 without Postgres). Both return `x-app-version`.
- Metrics: Prometheus text on port `9464` (`METRICS_PORT`), path `/metrics`, scraped through the ServiceMonitor from `components/api`. Never on the public `http` port. Own series: `tex_renders_total{outcome}`.
- The master CV waits for the PDF tool for up to 65 s: an exception to the contract's 10 s request budget, like the tool's own 60 s. A caller of `cv.pdf` needs a longer deadline than for the other routes.

Conventions for agents and people: `AGENTS.md`; library rules: `.claude/rules/`.
