# Phase 1 validation record

Validation executed on 18 December 2026 in a Linux build workspace using Node.js 24.24.0, npm 11.21.3, Python 3.12.16 and PostgreSQL 16.16. The database server was a temporary embedded PostgreSQL binary used only for verification. It is not part of the delivered dependency set or system architecture.

| Check | Result | Scope |
| --- | --- | --- |
| npm dependency installation | Passed | Clean Linux dependency resolution, cross-platform lockfile retained |
| Prisma client generation | Passed | Prisma 6.19.3 |
| SQL migration | Passed | Real PostgreSQL 16.16 test database |
| ESLint | Passed | Backend and frontend source and tests |
| TypeScript | Passed | Both workspaces |
| Production builds | Passed | Express TypeScript build and Next.js production build |
| Backend unit and HTTP tests | 15 passed | Validation, policy, cryptography, safe errors, rate limiting, readiness failures and signed S3 request contract |
| PostgreSQL integration | 7 passed | Registration, RBAC, simultaneous device requests, refresh replay revocation, expired subscriber, suspension/logout, constraints, draft filtering |
| Frontend component tests | 3 passed | Form validation, successful and failed sign-in |
| Python tests | 6 passed | Health/readiness, missing route, invalid configuration |
| npm audit --omit=dev | 0 reported vulnerabilities | Registry audit of production npm dependency graph on validation date |
| Compose YAML parsing | Passed | Loopback ports, storage, volume declarations, verified pinned RustFS image metadata |
| Windows setup and live stack | Pending | Run PowerShell setup and verification on learner machine |
| GitHub push and CI | Pending | Requires learner repository authentication |

**Total 31 automated tests passed.** Backend unit tests use doubles for infrastructure where appropriate. Real PostgreSQL tests use Redis and storage doubles. The S3 request contract test uses a local HTTP server to inspect signed operations (HEAD/PUT/DELETE); it is not a live RustFS service test. The RustFS image manifest was verified via the registry (Linux amd64 and arm64). Docker Engine and Windows PowerShell were unavailable in the Linux validation workspace. Actual Redis and storage readiness, anonymous bucket rejection, Windows installation, and live UI/API checks are included in scripts/verify-phase1.ps1 for local execution.

The Python suite emitted one dependency deprecation warning. The Next.js build may emit a Next-specific lint integration warning; the explicit workspace ESLint check is the authoritative lint check. This evidence does not represent a full image or Python dependency security audit, deployment, or a completed assessment of playback links. Those checks are scheduled in later phases.

Reproduce the full local checks in PowerShell:

```powershell
.\scripts\setup-phase1.ps1
.\scripts\start-phase1.ps1
.\scripts\verify-phase1.ps1
.\scripts\test-phase1.ps1
npm run build
```
