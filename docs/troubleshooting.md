# Windows troubleshooting

| Issue | What to do |
| --- | --- |
| Execution policy blocks script | Run Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass in the current terminal. |
| Node or Python command not found | Install Node.js 22/24 and Python 3.12, then reopen PowerShell. |
| Docker command fails | Start Docker Desktop Linux containers and wait for the engine. |
| Port in use | Run Get-NetTCPConnection -State Listen and identify the owning process. Preserve other projects; only stop StreamSphere if you own the process. |
| RustFS image pull error | Check network access to Docker Hub, available disk and exact image tag in compose.yml. Do not substitute an unverified image. |
| npm ECONNRESET | Retry npm ci --include=optional after checking connection; it uses package-lock.json. |
| Prisma EPERM on engine DLL | Stop only the StreamSphere API/dev terminal with Ctrl+C and rerun npm run db:generate, then reopen services. |
| Prisma cannot reach PostgreSQL | Run docker compose ps; inspect docker compose logs db; run scripts/setup-phase1.ps1 after resolving the problem. |
| Readiness storage false | Run docker compose logs storage and npm run db:seed with the .env loaded. Private bucket must exist. |
| Redis readiness false | Run docker compose logs redis. Verify the existing Redis password matches .env. |
| Invalid credentials | Use scripts/show-demo-password.ps1. Existing demo passwords are preserved. The suspended demo cannot login and expired demo cannot register devices. |
| Website loads but API fails | Confirm API readiness, keep start-api.ps1 running, and use http://localhost:3218. |
| Rate limited (429) | Wait one minute before trying again. The local proxy shares the configured IP budget. |
| Database test fails due to missing test database | Run scripts/test-phase1.ps1, which creates streamsphere_test and migrates it. Do not point tests at streamsphere. |
| Demo verification fails after editing a demo subscription | Verification expects initial seed state; use a separate registered account to experiment, or restore the initial plan through Staff. |
| Reinstall after stopping services | Preserve .env and Docker volumes, then rerun setup. |

Inspect only this project's resource status:

```powershell
docker compose ps
docker compose logs --tail 60 db redis storage
Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
  Where-Object LocalPort -In 3218,5218,8218,55418,56318,9218,9219 |
  Select-Object LocalAddress,LocalPort,OwningProcess
```

No Docker volumes should be removed during ordinary troubleshooting. A physical disk or Docker volume outage needs a backup/restore decision.
