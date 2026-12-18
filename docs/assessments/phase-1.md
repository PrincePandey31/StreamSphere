# Assessment evidence — Phase 1

| Assessment | Implemented in this phase | Remaining |
| --- | --- | --- |
| 01 Streaming frontend | Functional browse/login/registration/account/plans/staff UI | Full player, playlist, progress, editor views in Phase 3 |
| 02 Streaming backend | Auth, subscriptions, devices, public catalog, staff APIs | Upload/processing/write catalog/playback/playlist/history in Phases 2–3 |
| 03 Media database | Versioned migration, foreign keys, indices, constraints and model foundation | Domain transaction/write and worker behavior in later phases |
| 04 Security | JWT, rotation, session revocation, RBAC, server-side entitlement checks | Signed protected media delivery and replay regression in Phase 3 |
| 05–08 Processing, recommendations, sessions, integrations | FastAPI base, private storage, future database tables | Actual processing, recommendation ranking, playback and sandbox payment in Phases 2–4 |
| 09 Docker | Local PostgreSQL, Redis, RustFS with private loopback mounts | App/worker images and full environments in Phase 5 |
| 10 Git | Git ignore, migration version, installation and commit instructions | Actual GitHub commits, protection and review evidence from learner |
| 11–13 CI/testing/API documentation | Unit, HTTP, UI, Python and DB tests and Phase 1 API reference | Full CI, Playwright, media regression, OpenAPI and Postman in Phase 5 |
| 14–15 Deployment/incidents | Local readiness and test outage handling | Deployment, backup/restore, incident reports and monitoring in Phase 6 |

## Demonstration evidence to collect after setup

1. Capture docker compose ps and the ready responses without credentials.
2. Show the catalog with a search and plans.
3. Show login and account entitlement for Free, Premium and Expired without displaying password.
4. Run scripts/test-phase1.ps1 and scripts/verify-phase1.ps1. Capture pass counts and command exit results.
5. Show a staff-only operation and viewer denial from the test suite.
6. Commit the Phase 1 source and sanitized evidence; save the GitHub URL.
7. Explain how a consumed refresh token revokes a session and why an expired entitlement is evaluated using the current server time.

No hosted URL or CI success is claimed for this phase. Refer to the validation record for checks actually executed by the package author.
