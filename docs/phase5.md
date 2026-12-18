# Phase 5 — Containerization, quality gates and security regression

## Windows upgrade
Requires a working Phase 4 source installation, existing .env and Docker Desktop in Linux container mode. Stop the old StreamSphere API, web, worker and media terminals first to free only this project's host ports; leave Docker infrastructure and other projects untouched. Extract the complete ZIP to a separate staging directory and run Apply-Phase5.ps1 -ProjectRoot P:\StreamSphere. The upgrade verifies Phase 4 migration and source hashes, backs up replaced sources and keeps existing local configuration and volumes. Locally modified sources are reported before copying.

From P:\StreamSphere run:
- scripts/setup-phase5.ps1 — validates Compose, starts/reuses DB, Redis and storage, builds the shared Linux image, applies migrations and idempotently seeds missing demo records.
- scripts/start-phase5.ps1 — brings up four application containers and waits for health checks.
- scripts/test-phase5.ps1 — optional full regression inside a temporary tool container using the separate streamsphere_test database; runs lint, types, Node/Python suites and OpenAPI checks.
- scripts/verify-phase5.ps1 — checks host readiness and runs the end-to-end container smoke test.
- scripts/stop-phase5.ps1 — stops only four application containers; keeps infrastructure running and all data intact.

No host Node.js, Python or FFmpeg installation is required for Phase 5. Docker provides them. Images and build cache consume disk space on Docker Desktop's selected virtual disk; make sure it has sufficient free space. All app processes use the same image to reduce duplication. This is a local production-style build, not a public production deployment. The image retains development dependencies for migrations and isolated regression tests, so it is larger than a minimal runtime image. Never run docker compose down -v on your local project unless intentionally deleting all its data.

## Service map

| Service | Host binding | Container endpoint |
|---|---|---|
| Web | 127.0.0.1:3218 | web:3218 |
| API | 127.0.0.1:5218 | api:5218 |
| Media readiness | 127.0.0.1:8218 | media:8218 |
| FFmpeg worker | none | PostgreSQL queue |
| PostgreSQL | 127.0.0.1:55418 | db:5432 |
| Redis | 127.0.0.1:56318 | redis:6379 |
| RustFS object store | 127.0.0.1:9218 | storage:9000 |
| RustFS console | 127.0.0.1:9219 | storage:9001 |

The project name and existing volumes are unchanged. The web proxy routes /api/v1 requests to the internal API and serves the production Next.js build. API default host binding remains loopback for non-container use; the overlay enables container listening. The storage URI is internal and not exposed to browsers. No new host ports are reserved. Application services run as non-root with dropped Linux capabilities, no-new-privileges, bounded container log rotation, health checks and restart policies. The worker has a long shutdown grace period for FFmpeg; its end-to-end function is tested by the live smoke, rather than claiming a worker health endpoint.

## Regression and security
The normal automated regression includes the previous four phases plus perimeter checks for headers, CORS, unauthorized private routes and forged media signatures. The browser-facing Next.js response includes frame denial, nosniff, no-referrer and restrictive permissions policy. The API retains existing Helmet, JWT session checks, rate limits, role and ownership controls, and private media validation. The sandbox remains disabled by default unless the existing .env opts in. Existing Phase 4 simulated orders, accounts and stored videos remain intact. Sandbox payments are not real charges; the email adapter creates local captures and sends no email.

The container smoke generates a unique synthetic viewer and test title, tests registered playback, waits for actual FFmpeg HLS output, fetches a signed segment, then ends playback and confirms access is denied. It checks admin analytics authorization, recommendation availability, and the billing simulator only if enabled. It leaves the synthetic viewer and payment records for inspection and attempts to unpublish the test title and revoke disposable sessions/devices. It needs the existing demo administrator password to match DEMO_PASSWORD. It does not automate actual browser decoding or measure load capacity.

## GitHub Actions
The workflow .github/workflows/quality.yml runs on push, PR and manual dispatch. It uses a disposable PostgreSQL service, Node 22 and Python 3.12, FFmpeg, npm ci with optional Linux dependencies, Prisma generation/migrations, TypeScript, lint, JS and Python tests, OpenAPI coverage and production build.
Separate jobs run npm audit (high/critical threshold), pip-audit, and a complete Compose build/smoke using randomly generated CI-only secrets. The container job removes volumes only on its isolated ephemeral runner. Audit jobs fail on findings or scanner errors rather than silently suppressing reports. No cloud deployment, registry credential or paid API is needed. Versioned tags are used for base images and actions; immutable pinning and registry publication can be added in Phase 6. The workflow does not publish anything or open public network ports.
Check the Actions tab after pushing; do not claim success until all jobs show green.

## API documentation
docs/openapi.json describes all 42 current operations, request shapes, security modes, path/query parameters and generic response envelopes. It is an OpenAPI 3.0.3 document; detailed response field contracts remain in the phase guides and source. scripts/check-api-docs.mjs compares the documented routes against the actual Express route registrations, including methods. This validates coverage, not every response schema.

## Verification evidence and limitations
The Linux workspace can run Node, Python and an isolated real PostgreSQL instance. Docker Engine is not installed in this workspace; the Compose commands and actual container-to-container network, RustFS integration and GitHub Actions runs must be verified on the user's machine or CI. Dependency scan results depend on live advisory service availability; no vulnerability-free claim is made. This phase does not expose a public URL, change any other project's ports, configure HTTPS or deploy to a hosting service.
