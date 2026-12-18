# Phase 1 API reference

Base URL http://127.0.0.1:5218/api/v1

Successful JSON responses have a data field and requestId. Errors have error.code, error.message and requestId. Logout and device removal return 204 with no body. The health endpoints use their own lightweight status contract.

| Method | Endpoint | Access and purpose |
|---|---|---|
| GET | /health (root) | Liveness |
| GET | /ready (root) | PostgreSQL, Redis and RustFS readiness |
| POST | /auth/register | JSON email, displayName, password (12–128 characters); creates Free subscription |
| POST | /auth/login | JSON email, password; access token and refresh cookie |
| POST | /auth/refresh | Refresh cookie, JSON empty object; rotate |
| POST | /auth/logout | Refresh cookie, JSON empty object; revoke |
| GET | /me | Bearer token |
| GET | /plans | Public sandbox plans |
| GET | /subscriptions/me | Bearer token; effective entitlement and subscription |
| GET | /devices | Bearer token; owned active devices |
| POST | /devices | Bearer token; UUID externalId and label, idempotent |
| DELETE | /devices/:id | Owner only; revoke device |
| GET | /catalog | Public published only; q/category/page/pageSize |
| GET | /categories | Public category list |
| GET | /staff/users | Support/admin; page/pageSize/q |
| PATCH | /staff/users/:id/subscription | Support/admin; synthetic planCode/status/expiresAt |
| PATCH | /admin/users/:id/status | Admin; status ACTIVE or SUSPENDED |

`GET /health` and `GET /ready` are outside /api/v1. Python provides its own OpenAPI at http://127.0.0.1:8218/docs. A complete business OpenAPI specification/Postman collection is planned for Phase 5.

## Examples (PowerShell)

Load the private configuration in a local shell.

```powershell
. .\scripts\common.ps1
Import-StreamSphereEnvironment
$base = "http://127.0.0.1:5218/api/v1"
$login = Invoke-RestMethod "$base/auth/login" -Method Post -ContentType "application/json" -Body (@{
    email = "premium@streamsphere.example"
    password = $env:DEMO_PASSWORD
} | ConvertTo-Json) -SessionVariable session
$headers = @{ Authorization = "Bearer $($login.data.accessToken)" }
Invoke-RestMethod "$base/me" -Headers $headers
Invoke-RestMethod "$base/subscriptions/me" -Headers $headers
Invoke-RestMethod "$base/devices" -Method Post -ContentType "application/json" -Headers $headers -Body (@{
    externalId = [guid]::NewGuid().ToString()
    label = "Test laptop"
} | ConvertTo-Json)
Invoke-RestMethod "$base/auth/logout" -Method Post -ContentType "application/json" -Body "{}" -WebSession $session
```

Keep the access token private and do not print the login object in evidence. Registration is public but always creates VIEWER and Free. Malformed input returns 400, invalid access 401, authorization denial 403, missing owned resource 404, duplicate/limit conflict 409, unexpected body type 415, throttling 429 and dependency failure 503.

A staff account updates a plan with the following body, using its authorized access token. The expiry is UTC ISO 8601. Free requires null. A past expiry is valid for testing an expired paid account.

```json
{"planCode":"PREMIUM","status":"ACTIVE","expiresAt":"2027-01-31T23:59:59Z"}
```
