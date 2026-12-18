. "$PSScriptRoot/common.ps1"
Set-Location -LiteralPath $script:StreamSphereRoot
Import-StreamSphereEnvironment
$api = "http://127.0.0.1:$env:API_PORT"
$media = "http://127.0.0.1:$env:MEDIA_ENGINE_PORT"
Wait-StreamSphereHttp -Uri "$api/ready" -TimeoutSeconds 90
Wait-StreamSphereHttp -Uri "$media/ready" -TimeoutSeconds 90
Wait-StreamSphereHttp -Uri "http://localhost:3218" -TimeoutSeconds 120
$ready = Invoke-RestMethod "$api/ready"
if ($ready.status -ne "ready" -or -not ($ready.checks.database -and $ready.checks.redis -and $ready.checks.storage)) { throw "API dependency readiness failed." }
$anonymousDenied = $false
try {
    Invoke-WebRequest -Uri "http://127.0.0.1:9218/$env:STORAGE_BUCKET" -Method Head -UseBasicParsing -TimeoutSec 5 | Out-Null
} catch {
    if ($_.Exception.Response) {
        $statusCode = [int]$_.Exception.Response.StatusCode
        $anonymousDenied = $statusCode -in @(401,403,404)
    }
}
if (-not $anonymousDenied) { throw "Anonymous access to storage was not explicitly denied." }
Write-Host "PASS PostgreSQL, Redis and private storage readiness"
$pythonReady = Invoke-RestMethod "$media/ready"
if ($pythonReady.status -ne "ready") { throw "Media-engine readiness failed." }
Write-Host "PASS FastAPI readiness and Next.js response"
$plans = Invoke-RestMethod "http://localhost:3218/api/v1/plans"
if (@($plans.data).Count -ne 4) { throw "Expected four plans through Next proxy." }
$catalog = Invoke-RestMethod "$api/api/v1/catalog"
if ($catalog.data.total -lt 6 -or @($catalog.data.items | Where-Object {$_.slug -eq "unpublished-sample"}).Count -gt 0) { throw "Seed catalog verification failed." }
Write-Host "PASS plans and published synthetic catalog"
foreach ($account in @("free","premium","expired")) {
    $body = @{email="$account@streamsphere.example";password=$env:DEMO_PASSWORD} | ConvertTo-Json -Compress
    $result = Invoke-RestMethod -Uri "$api/api/v1/auth/login" -Method Post -ContentType "application/json" -Body $body -SessionVariable cookies
    try {
        $headers = @{Authorization="Bearer $($result.data.accessToken)"}
        $ent = (Invoke-RestMethod -Uri "$api/api/v1/subscriptions/me" -Headers $headers).data.entitlement
        if ($account -eq "free" -and (-not $ent.active -or $ent.premiumAccess)) { throw "Free entitlement mismatch." }
        if ($account -eq "premium" -and (-not $ent.active -or -not $ent.premiumAccess)) { throw "Premium entitlement mismatch." }
        if ($account -eq "expired" -and ($ent.active -or $ent.premiumAccess)) { throw "Expired entitlement mismatch." }
        Write-Host "PASS $account account and entitlement"
    } finally {
        Invoke-RestMethod -Uri "$api/api/v1/auth/logout" -Method Post -ContentType "application/json" -Body "{}" -WebSession $cookies | Out-Null
    }
}
Write-Host "PASS Phase 1 live verification." -ForegroundColor Green
