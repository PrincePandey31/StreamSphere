# StreamSphere · Phase 5

**Start with [the Phase 5 container and quality guide](docs/phase5.md).** One Docker image runs the API, web, FFmpeg worker and media service on existing ports, with GitHub Actions, security regression and [OpenAPI documentation](docs/openapi.json). Earlier notes are retained below.

---

# StreamSphere · Phase 4

**Start with [the Phase 4 setup and product guide](docs/phase4.md).** New: content-based personalized suggestions, admin playback analytics, a simulated subscription checkout, durable local email receipts and a completion event in the player. The previous phase notes below are retained for history.

---

# StreamSphere · Phase 3

**Start with [the Phase 3 setup and playback guide](docs/phase3.md).** This version adds plan-filtered HLS, signed media URLs, concurrent stream checks, resume, history and playlists. The earlier setup and limitations below describe the Phase 2 baseline.

---

# StreamSphere

**Video Content, Playback Entitlements & Subscription Platform**

StreamSphere is an educational OTT engineering project for the Orion LMS technical assessment. Phase 1 established the monorepo, authoritative PostgreSQL schema, local infrastructure, account security, subscription entitlement policy, device management, read-only discovery catalog, and FastAPI service boundary.

The six-phase roadmap covers fifteen assessments. Phase 2 adds Content Studio, authorized MP4 ingestion, a persistent PostgreSQL processing queue, FFmpeg HLS conversion and thumbnails. Media objects remain private: there are no viewer playback links, real payments, recommendations or public deployment in this release.

## Phase 2 upgrade (existing Phase 1 installation)

Stop this project's API, Next.js and media-engine terminals with Ctrl+C. Leave other projects running. Confirm that FFmpeg and FFprobe are installed with the following commands (install with `winget install --id Gyan.FFmpeg -e` if absent and reopen PowerShell).

```powershell
ffmpeg -version
ffprobe -version
```

Extract the Phase 2 ZIP to a **separate staging folder**, not over the repository. Run its `Apply-Phase2.ps1 -ProjectRoot P:\StreamSphere`. The installer preflights SHA-256 file hashes, refuses modified existing files rather than overwriting them, and backs up replaced files under `.local`. It never replaces `.git`, `.env` or database files.

```powershell
cd P:\StreamSphere
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\setup-phase2.ps1
.\scripts\start-phase2.ps1
# New PowerShell window in the same project root:
.\scripts\verify-phase2.ps1
```

Phase 2 uses the same Docker containers, ports and storage bucket. Setup installs existing locked dependencies, applies the additive migration, preserves demo users/secrets and runs all tests. Keep the API, web, media-engine and queue-worker windows running. The worker handles one job at a time to limit laptop resource usage. See [Phase 2 guide](docs/phase2-guide.md) for the Studio walkthrough, API contract and validation boundaries.


## Technology stack

| Layer | Implemented |
| --- | --- |
| Frontend | Next.js App Router, React, TypeScript, Tailwind CSS, TanStack Query, Zod |
| Business API | Express, Node.js, TypeScript, versioned REST |
| Data | PostgreSQL 16, Prisma 6 with SQL constraints |
| Security | Argon2id, HS256 access JWTs, hashed rotating opaque refresh tokens, server-side sessions, RBAC |
| Infrastructure | Redis 7 (rate limits), RustFS (private S3-compatible bucket), Docker Compose |
| Python | FastAPI, Pydantic, Uvicorn, pytest, HTTPX-backed TestClient |
| Tests | Vitest, Supertest, React Testing Library, pytest, real PostgreSQL integration suite |
| Quality | ESLint, Prettier, TypeScript checks, npm lockfile |

No Ollama or LLM service is required.

**Storage decision.** The original plan used MinIO. Its historical public images are no longer anonymously available from the tested Docker Hub and Quay endpoints. Phase 1 uses RustFS 1.0.7, a pinned S3-compatible local sandbox with equivalent object-storage functionality. The application uses the AWS S3 SDK, keeping the provider replaceable. See [RustFS Docker instructions](https://docs.rustfs.com/en/installation/container/docker) and the [release notes](https://github.com/RustFS/RustFS/releases/tag/1.0.7). The assessment requires sandbox object storage, so this is a provider substitution rather than a change to the prescribed business stack.

## Requirements

- Windows 11 and PowerShell 5.1 or PowerShell 7.
- Node.js 22 or 24 LTS recommended and npm 10 or newer.
- Python 3.11–3.13 (3.12 recommended).
- Docker Desktop running Linux containers and Compose v2 with the `--wait` option.
- Git, internet access to install dependencies and pull Docker images, and several GB of free space.
- An available P: drive. Docker images and virtual disks may still use the Docker Desktop storage location. Move that disk image via Docker Desktop settings if needed.

## Original Phase 1 / fresh installation (PowerShell)

For a fresh installation of this complete source, extract the StreamSphere source folder from the Phase 2 ZIP. The examples below show the original Phase 1 installer; FFmpeg is required before running the updated test suite. If `P:\StreamSphere` already exists, preserve it and choose a fresh location rather than extracting over it.

```powershell
$zip = Join-Path $HOME "Downloads\StreamSphere-Phase-2.zip"
if (Test-Path "P:\StreamSphere") { throw "P:\StreamSphere already exists." }
Expand-Archive -LiteralPath $zip -DestinationPath "P:\StreamSphere-Phase2-Staging"
Move-Item "P:\StreamSphere-Phase2-Staging\StreamSphere" "P:\StreamSphere"
Set-Location "P:\StreamSphere"
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\scripts\setup-phase1.ps1
```

Setup generates independent random secrets in `.env`, starts only StreamSphere's three long-running Docker services (plus a one-time storage volume-permissions helper), installs dependencies with npm ci, generates Prisma Client, applies migrations, seeds the private bucket and synthetic data, creates the local Python virtual environment, and runs tests including the isolated test database.

The script preserves existing `.env`, demo users and data on subsequent runs. It never resets a database or changes other projects' ports. If a required port is busy, Docker or the relevant service fails with a diagnostic. Do not terminate an unrelated process to make room.

```powershell
.\scripts\start-phase2.ps1
.\scripts\verify-phase2.ps1
```

The start script opens four PowerShell windows. Keep them running. The verification script waits for the services and exercises real storage/Redis/database readiness, catalog, browser proxy, login, subscription entitlement and logout.

You can start the apps in four separate terminals instead.

```powershell
# Terminal 1
cd P:\StreamSphere
.\scripts\start-api.ps1

# Terminal 2
cd P:\StreamSphere
.\scripts\start-media.ps1

# Terminal 3
cd P:\StreamSphere
.\scripts\start-web.ps1

# Terminal 4
cd P:\StreamSphere
.\scripts\start-worker.ps1
```

## Service URLs

| Service | Address |
| --- | --- |
| Web | http://localhost:3218 |
| API | http://127.0.0.1:5218/api/v1 |
| API liveness | http://127.0.0.1:5218/health |
| API readiness | http://127.0.0.1:5218/ready |
| FastAPI docs | http://127.0.0.1:8218/docs |
| FastAPI readiness | http://127.0.0.1:8218/ready |
| PostgreSQL | 127.0.0.1:55418 |
| Redis | 127.0.0.1:56318 |
| RustFS S3 API | http://127.0.0.1:9218 |
| RustFS console | http://127.0.0.1:9219 |

Use `http://localhost:3218` for browser authentication. It is the configured origin. Next's same-origin rewrite forwards /api/v1 requests to the Express API. Infrastructure ports are bound to loopback; this development stack is not a public deployment.

## Demo accounts

Run:

```powershell
.\scripts\show-demo-password.ps1
```

All initially seeded demo accounts share the generated synthetic demo password. Keep it private. The initial paid plans expire 30 days after seed; rerunning seed does not extend or reset accounts. A suspended account is intentionally unable to sign in.

| Email | Role | Initial plan/state |
| --- | --- | --- |
| admin@streamsphere.example | ADMIN | Ultimate |
| editor@streamsphere.example | CONTENT_EDITOR | Premium |
| media@streamsphere.example | MEDIA_OPS | Premium |
| support@streamsphere.example | SUBSCRIPTION_SUPPORT | Premium |
| free@streamsphere.example | VIEWER | Free |
| basic@streamsphere.example | VIEWER | Basic |
| premium@streamsphere.example | VIEWER | Premium |
| ultimate@streamsphere.example | VIEWER | Ultimate |
| expired@streamsphere.example | VIEWER | Expired Premium |
| suspended@streamsphere.example | VIEWER | Suspended |

### Demo walkthrough

1. Open the homepage and search the six published synthetic titles. Draft content is hidden.
2. Select Plans to view the four synthetic plans. No payment can be made.
3. Sign in as free or premium. Open Account and register a browser device. Re-registering the same browser is idempotent.
4. Sign in as expired. Its entitlement is inactive and new device registrations are denied.
5. Sign out and try suspended. Expect a generic credential error.
6. Use support or admin and select Staff. Search synthetic users and set a plan and expiry. The simulated entitlement change is audited and may revoke excess devices and active playback records.
7. Admin can suspend or activate another account. A viewer cannot use these staff APIs.

The browser does not store access or refresh credentials in localStorage. A random device identifier is stored there for registration. Access JWTs remain in memory; refresh tokens are HttpOnly cookies. Retry of a consumed refresh token revokes that session family. Simultaneous refreshes from different tabs may require signing in again; this is a deliberate conservative replay policy for Phase 1.

## Testing

```powershell
.\scripts\test-phase1.ps1
npm run build
```

The database tests create/use a separate `streamsphere_test` database in the same local container, never the dev database. Test records are uniquely named and cleaned up. Unit and HTTP tests use controlled dependency doubles; the integration tests use real PostgreSQL and controlled Redis/storage doubles. The live verification script checks real configured Redis and RustFS.

To record local evidence:

```powershell
New-Item -ItemType Directory -Force docs\evidence\local
.\scripts\test-phase1.ps1 | Tee-Object docs\evidence\local\test-phase1.txt
.\scripts\verify-phase1.ps1 | Tee-Object docs\evidence\local\verify-phase1.txt
docker compose ps
```

Do not include tokens, generated passwords or `.env` in screenshots, logs or commits. The local evidence directory is ignored, so sanitize and manually choose evidence you intend to commit.

## Shutdown

Stop the app terminals with Ctrl+C. Stop only this project's infrastructure when needed.

```powershell
.\scripts\stop-infrastructure.ps1
```

Named volumes remain intact. No volume deletion is needed for normal work.

## Git workflow

Create an empty repository named StreamSphere in your GitHub account if it does not exist. Then run in the project root.

```powershell
git init -b main
git status --short
git check-ignore .env
git add .
git diff --cached --stat
git commit -m "Initialize StreamSphere monorepo, database and authentication"
git remote add origin https://github.com/PrincePandey31/StreamSphere.git
git push -u origin main
```

If Git is already initialized, omit git init. If origin exists, inspect `git remote -v` before changing it. If the remote repository already has commits, fetch and reconcile the history. Do not force-push or overwrite unrelated history.

## Documentation

- [Phase 2 guide and evidence](docs/phase2-guide.md)
- [Phase 1 assessment and evidence](docs/assessments/phase-1.md)
- [Architecture, security model and database ER diagram](docs/architecture.md)
- [API reference and examples](docs/api-phase1.md)
- [Validation record](docs/evidence/phase1-validation.md)
- [Roadmap and remaining assessments](docs/roadmap.md)
- [Troubleshooting](docs/troubleshooting.md)

## Known boundaries

Phase 2 is a local synthetic implementation. Media processing is enabled, but playlist, playback authorization and playback delivery are not yet enabled. The current entitlement policy is necessary foundation for playback enforcement. It does not by itself prove that old media links are denied, because no viewer media delivery endpoint exists yet. Phase 3 must check live session, subscription and device authorization for each protected media request. The local RustFS root credential is used for sandbox initialization and readiness; production requires a restricted service account, TLS, separate migration credentials and a private network. Docker, Windows scripts and the complete live stack require verification on the learner's machine.

## License and responsible use

Synthetic catalog titles and project source are for assessment use. Do not upload private or copyrighted media without authorization, process real payments, or expose the development demo credentials or infrastructure publicly.
