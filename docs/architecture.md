# Phase 1 architecture

```mermaid
flowchart TD
  Browser["Browser"] --> Web["Next.js"]
  Web --> API["Express API"]
  API --> PG["PostgreSQL"]
  API --> Redis["Redis rate limiter"]
  API --> RustFS["Private RustFS bucket"]
  Media["FastAPI media service"] --> Probe["Health and readiness"]
```

FastAPI is a separately run service with no DB connection or processing endpoint in this phase.
Express alone owns business state. Redis stores rate-limit counters, not authoritative subscription state. RustFS owns private future media bytes. The PostgreSQL row for a media asset will own its metadata and storage key.

## Database relationships

```mermaid
erDiagram
    User ||--o{ AuthSession : authenticates
    AuthSession ||--o{ RefreshToken : rotates
    User ||--o| Subscription : holds
    Plan ||--o{ Subscription : defines
    User ||--o{ Device : owns
    User ||--o{ AuditLog : acts
    Category ||--o{ Content : classifies
    Content ||--o{ MediaAsset : contains
    MediaAsset ||--o{ Rendition : encodes
    MediaAsset ||--o{ Thumbnail : depicts
    MediaAsset ||--o{ ProcessingJob : processes
    User ||--o{ PlaybackSession : watches
    Device ||--o{ PlaybackSession : runs
    Content ||--o{ PlaybackSession : delivers
    User ||--o{ WatchProgress : saves
    Content ||--o{ WatchProgress : tracks
    User ||--o{ Playlist : owns
    Playlist ||--o{ PlaylistItem : holds
    Content ||--o{ PlaylistItem : references
```

The initial SQL migration creates enums, foreign keys, unique keys, indexes and check constraints. The schema supports movie, series and episode metadata. An episode needs a parent content ID plus positive season/episode numbers; Phase 2 must also enforce that the parent is a series, handle publication consistency, and implement write APIs/storage job workflows. The composite foreign key on PlaybackSession (deviceId, userId) prevents attaching another user's device. Entitlements are derived from the subscription and plan in real time, avoiding duplicate authorization truth.

## Authentication data flow

```mermaid
sequenceDiagram
  participant U as Browser
  participant A as Express
  participant P as PostgreSQL
  U->>A: Login (JSON)
  A->>P: Load user and verify account
  A->>A: Verify Argon2id hash
  A->>P: Store session and refresh digest
  A-->>U: Access JWT and HttpOnly cookie
  U->>A: Authenticated request
  A->>P: Recheck session and account
  A-->>U: Authorized response
  U->>A: Refresh cookie
  A->>P: Lock user and session, rotate digest
  A-->>U: New access JWT and cookie
```

- Access JWTs use HS256, issuer, audience, subject, session ID, expiry and token ID. Only the JWT secret is needed to sign them; verification additionally checks session existence, expiry, revocation, account status and user identity from PostgreSQL.
- Refresh tokens are opaque 384-bit random values. SHA-256 digests are stored, not bearer values. A single transaction locks the user then the session, consumes the old token and inserts a replacement. Replay commits family revocation before the API returns 401. Session expiry is fixed at creation and cannot extend indefinitely.
- Cookies are HttpOnly, SameSite Strict, scoped to /api/v1/auth. Secure is disabled only for loopback HTTP. The frontend uses a single in-tab refresh operation and same-origin proxy. Cookie endpoints reject unexpected origins and non-JSON requests.
- Argon2id uses 19 MiB memory, two iterations and one parallel lane. A dummy hash is checked for unknown emails to reduce timing differences. Redis atomically limits authentication operations per connection IP. Because local Next proxies requests, the rate budget may be shared by browser users; production must configure trustworthy proxy addresses and rate-limiting policy.
- Login returns generic credential failures for missing, wrong-password and suspended users. Password hashes, secrets, cookies and auth headers are never included in response bodies or structured log messages.
- Demo subscription changes do not charge money. Plan price is stored as integer paise. Authorization uses server timestamps. Paid subscriptions require an expiry. Free subscriptions have no fixed expiry. Inactive subscriptions yield no streaming or registration allowance.
- User row locks serialize device registration, subscription changes and suspension. Device registration uses a user/external-id unique key for idempotency. A downgraded plan revokes excess devices and ends active playback records.
- Catalog query pagination uses deterministic ordering and a repeatable-read transaction so total and page data describe the same snapshot. Draft content is never published by the read APIs.
- Errors have safe code, message and request ID. Readiness checks PostgreSQL, Redis and private bucket existence independently with deadlines. API shutdown closes its HTTP listener, Redis and Prisma.
- Future playback delivery must check current entitlements and session ownership on every protected manifest/segment request. Expired links, CDN cache behavior, no-store policies, token audience, device/session concurrency and buffered-data limitations will be addressed in Phase 3. Phase 1 does not deliver media.

## Trade-offs

The monorepo uses npm workspaces and Prisma 6 to share build commands and retain predictable migration tooling on Windows. Database constraints beyond Prisma's schema syntax are kept in reviewed SQL. All business writes are in Express. The lightweight Next frontend is a working foundation rather than the final player. Local Docker contains only PostgreSQL, Redis and RustFS; the apps run as ordinary Windows processes to keep RAM use modest. In later phases container images and CI will manage the full stack.
