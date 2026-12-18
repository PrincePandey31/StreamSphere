# StreamSphere Phase 2 — Catalog and private media processing

## Scope
Phase 2 extends the Phase 1 database, security and subscription foundation. Assessment alignment: 02 backend, 03 media database, 05 FFmpeg/media pipeline, and 08 private object-storage integration. These are implemented contributions, not awarded marks.

## Workflow
1. Sign in as admin@streamsphere.example (all demo passwords can be retrieved locally with scripts/show-demo-password.ps1).
2. Select **Studio**. Choose an existing category or create a new one.
3. Create a MOVIE draft with a lowercase hyphenated slug and access tier. For SERIES, create the series first, publish its metadata, then create EPISODE drafts using the series UUID and positive season/episode numbers. Series cannot receive a video directly.
4. Select a movie or episode for upload. Upload original or authorized MP4 footage, no more than 32 MiB, 120 seconds, 1920×1080 and at least 144×144. An MP4 signature is checked at upload; FFprobe and FFmpeg validate actual content in the worker.
5. The job progresses QUEUED → RUNNING → SUCCEEDED, and asset state UPLOADED → PROCESSING → READY. A failed job shows a generic diagnostic. Retry explicitly (maximum three claims per asset); upload a corrected source for corrupt media. Byte-identical reuploads for the same title return the original asset.
6. When READY, the worker has stored a private master playlist, one or two variant playlists, MPEG-TS segments and a thumbnail. Studio shows rendition heights and thumbnail status; no viewer URL is exposed.
7. Publish the title. Verify it appears on Browse. Unpublish to hide it. Unpublishing a series also hides published episodes. Existing Phase 1 seeded published metadata remains accessible; newly published movie/episode drafts require a READY asset.

Roles: ADMIN can manage all Studio operations; CONTENT_EDITOR manages categories, drafts, metadata and publication; MEDIA_OPS views Studio, uploads and retries; VIEWER and SUBSCRIPTION_SUPPORT are denied access. All authenticated endpoints require the server-validated Phase 1 access token/session. Mutations are audited (including retry); internal worker attempts are recorded on the job.

## API reference
Prefix: `/api/v1/studio`. All use Authorization: Bearer access token. Responses retain Phase 1 data/error envelope.

| Method and path | Authorized role | Body/query | Result |
|---|---|---|---|
| GET /categories | editor/operator/admin | — | category id, slug, name |
| POST /categories | editor/admin | {slug,name} | 201 |
| GET /contents | editor/operator/admin | page,q | 20 results/page, asset/job summaries |
| POST /contents | editor/admin | {slug,title,description,accessTier,categoryId,type,seriesId?,seasonNumber?,episodeNumber?} | 201 draft |
| PATCH /contents/:id | editor/admin | partial slug/title/description/accessTier/categoryId | 200 |
| PATCH /contents/:id/publication | editor/admin | {status:"DRAFT" or "PUBLISHED"} | 200 or 409 |
| POST /contents/:id/assets | operator/admin | raw MP4, Content-Type: video/mp4, maximum 32 MiB | 201 new asset/queued job, 200 duplicate |
| POST /jobs/:id/retry | operator/admin | {} | 200 queued or 409 |

Phase 1 routes remain unchanged. Source and rendition keys, checksums and credentials are not returned by Studio. No unauthenticated object route exists. Upload copies bytes into memory with a strict size limit and two concurrent upload slots; for larger productions use streaming direct-to-private-storage ingestion and quotas instead.

## Processing architecture
Express validates authorization, content type, size and signature, hashes source bytes, stores the source object privately, and atomically creates the asset, job and audit event. A uniqueness constraint on the existing job idempotency key deduplicates identical content uploads. S3/SQL do not share a transaction; on known record conflicts, best-effort cleanup removes unused uploaded source objects. A storage or DB interruption may leave unreferenced private objects requiring an operator cleanup procedure in a later phase.

The standalone Node worker claims TRANSCODE jobs with PostgreSQL row-level locks and SKIP LOCKED. Each attempt gets a unique lease ID and 20-minute expiry. Expired claims become FAILED when the worker polls again; explicit retry is available up to three claims. A fenced transaction commits rendition, thumbnail, master key and job status together. Output prefixes are attempt-specific, preventing stale workers from overwriting newer objects. Failed attempts perform best-effort cleanup, but a hard crash may leave local temporary directories/unreferenced objects. The worker verifies source checksum and size before writing a local temp file. It invokes the Python media-engine module without shell interpolation, then uploads validated outputs. FFmpeg uses input format MOV/MP4, local-only protocol whitelist, disabled external data references, bounded dimensions/duration, two processing threads and timeouts. The FastAPI /ready endpoint checks FFmpeg/FFprobe availability; processing itself runs through the Python CLI, not a public HTTP service. This is a local assessment sandbox, not a hardened transcoding isolation environment for untrusted public uploads.

The HLS processor emits H.264/AAC (if audio exists) video variants at 360p/720p where source height permits, or a smaller even-height variant without upscaling. Four-second segments, fixed keyframe intervals, VOD end markers and a relative master playlist support adaptive playback in the next phase. Thumbnail generation takes a frame within the first second. Metadata-only series precede episode publication. Deletion/replacement/garbage collection and complete browser playback, play sessions, signed media delivery and watch history are deliberately deferred.

## Verification
- `scripts/test-phase2.ps1` runs lint, typechecks, API/unit/browser-component tests, Python processor tests, isolated PostgreSQL regression and production build.
- `scripts/verify-phase2.ps1` checks Phase 1 readiness first, creates a unique synthetic draft, generates an original two-second 720p color/test-pattern clip, posts it through the Next proxy twice, polls job status, publishes/unpublishes it and verifies discovery. It leaves the verification title and asset as a private draft for inspection.
- Collect sanitized screenshots of Studio, successful worker logs and Git commits. Do not publish credentials or private object keys.
- If a job stays QUEUED, open scripts/start-worker.ps1 in a terminal. If RUNNING after worker termination, wait for lease expiry (20 minutes from claim), then retry. If FFmpeg is absent, install it, restart terminal and verify ffmpeg/ffprobe on PATH. If Prisma generation hits EPERM, stop only the project's API/worker/windows started for StreamSphere before rerunning migration.
- If the local Next proxy or uploads fail, inspect the API and web terminals; test direct API at 127.0.0.1:5218 using an authorized token, never make the storage bucket public.

## Local validation record
The author executed a successful backend/Next.js production build, TypeScript typechecks, ESLint, 18 backend unit/HTTP tests, 3 frontend component tests, 8 Python tests (including actual 360p/720p conversion and FFprobe verification), and 9 integration tests using a temporary real PostgreSQL server. The media integration test uses an in-memory storage double and invokes the real Python/FFmpeg worker, checks idempotency, publication gating, retry and lease recovery. Existing Phase 1 tests remain included. Windows PowerShell/Docker/RustFS live verification must still be run on the user's machine; the Linux sandbox does not provide Docker or PowerShell. No deployment, CI run or GitHub push is claimed.
