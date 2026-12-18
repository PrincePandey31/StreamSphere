. "$PSScriptRoot/common.ps1"
Set-Location -LiteralPath $script:StreamSphereRoot
Import-StreamSphereEnvironment
$api = "http://localhost:3218/api/v1"
Wait-StreamSphereHttp -Uri "http://127.0.0.1:$env:API_PORT/ready" -TimeoutSeconds 90
Wait-StreamSphereHttp -Uri "http://127.0.0.1:$env:MEDIA_ENGINE_PORT/ready" -TimeoutSeconds 90
Wait-StreamSphereHttp -Uri "http://localhost:3218" -TimeoutSeconds 120
$plans = (Invoke-RestMethod "$api/plans").data
$basic = @($plans | Where-Object {$_.code -eq "BASIC"})[0]
if (!$basic -or $basic.pricePaise -le 0) { throw "BASIC plan missing." }
$email = "phase4-verify-$([guid]::NewGuid().ToString('N'))@streamsphere.example"
$password = New-StreamSphereSecret
$registration = Invoke-RestMethod -Uri "$api/auth/register" -Method Post -ContentType "application/json" -Body (@{email=$email;displayName="Phase 4 verification";password=$password}|ConvertTo-Json -Compress) -SessionVariable viewerCookies
$viewer = @{Authorization="Bearer $($registration.data.accessToken)"}
function Invoke-StreamSphereJson {
    param([string]$Path,[string]$Method,[hashtable]$Headers,[hashtable]$Data)
    (Invoke-RestMethod -Uri "$api$Path" -Method $Method -Headers $Headers -ContentType "application/json" -Body ($Data|ConvertTo-Json -Compress)).data
}
try {
    $recommendations = (Invoke-RestMethod "$api/recommendations" -Headers $viewer).data
    if (!$recommendations.active -or $recommendations.strategy -ne "cold-start" -or @($recommendations.items).Count -lt 1) { throw "Cold-start recommendations unavailable. Ensure published free titles exist." }
    $contentId = $recommendations.items[0].content.id
    $playlist = Invoke-StreamSphereJson -Path "/playlists" -Method Post -Headers $viewer -Data @{name="Phase 4 verification"}
    Invoke-RestMethod "$api/playlists/$($playlist.id)/items/$contentId" -Headers $viewer -Method Put | Out-Null
    $personal = (Invoke-RestMethod "$api/recommendations" -Headers $viewer).data
    if ($personal.strategy -ne "content-based" -or @($personal.items|Where-Object {$_.content.id -eq $contentId}).Count -gt 0) { throw "Personalization or seen-title filtering failed." }
    Write-Host "PASS cold-start recommendations and personalized ranking"
    $orders = (Invoke-RestMethod "$api/billing/orders" -Headers $viewer).data
    if (!$orders.enabled) { throw "Sandbox disabled. Run scripts/set-sandbox-payments.ps1 -Mode true and restart the API." }
    $failedOrder = Invoke-StreamSphereJson -Path "/billing/orders" -Method Post -Headers $viewer -Data @{planCode="BASIC";requestKey=[guid]::NewGuid().ToString()}
    $failure = Invoke-StreamSphereJson -Path "/billing/orders/$($failedOrder.id)/simulate" -Method Post -Headers $viewer -Data @{outcome="FAILED"}
    if ($failure.status -ne "FAILED" -or (Invoke-RestMethod "$api/subscriptions/me" -Headers $viewer).data.entitlement.planCode -ne "FREE") { throw "Failed payment affected the subscription." }
    Write-Host "PASS declined payment preserves subscription"
    $key=[guid]::NewGuid().ToString()
    $order=Invoke-StreamSphereJson -Path "/billing/orders" -Method Post -Headers $viewer -Data @{planCode="BASIC";requestKey=$key}
    $again=Invoke-StreamSphereJson -Path "/billing/orders" -Method Post -Headers $viewer -Data @{planCode="BASIC";requestKey=$key}
    if ($order.id -ne $again.id -or $order.amountPaise -ne $basic.pricePaise) { throw "Order idempotency or price check failed." }
    $done=Invoke-StreamSphereJson -Path "/billing/orders/$($order.id)/simulate" -Method Post -Headers $viewer -Data @{outcome="SUCCEEDED"}
    $replay=Invoke-StreamSphereJson -Path "/billing/orders/$($order.id)/simulate" -Method Post -Headers $viewer -Data @{outcome="SUCCEEDED"}
    if ($done.status -ne "SUCCEEDED" -or $done.subscriptionExpiresAt -ne $replay.subscriptionExpiresAt) { throw "Duplicate settlement extended the subscription." }
    $ent=(Invoke-RestMethod "$api/subscriptions/me" -Headers $viewer).data.entitlement
    if (!$ent.active -or $ent.planCode -ne "BASIC" -or !$ent.premiumAccess) { throw "Successful payment did not activate BASIC." }
    Write-Host "PASS sandbox checkout, idempotent settlement and entitlement"
    $inbox=(Invoke-RestMethod "$api/notifications" -Headers $viewer).data
    if ($inbox.transport -ne "LOCAL_EMAIL_CAPTURE" -or @($inbox.items).Count -ne 2) { throw "Receipt capture mismatch." }
    Write-Host "PASS local email receipt capture (no external delivery)"
    $denied=$false
    try { Invoke-RestMethod "$api/admin/analytics" -Headers $viewer | Out-Null } catch { if ($_.Exception.Response) { $denied=[int]$_.Exception.Response.StatusCode -eq 403 } }
    if (!$denied) { throw "Viewer analytics access was not denied." }
    $adminLogin=Invoke-RestMethod -Uri "$api/auth/login" -Method Post -ContentType "application/json" -Body (@{email="admin@streamsphere.example";password=$env:DEMO_PASSWORD}|ConvertTo-Json -Compress) -SessionVariable adminCookies
    try {
        $admin=@{Authorization="Bearer $($adminLogin.data.accessToken)"}
        $report=(Invoke-RestMethod "$api/admin/analytics?days=7" -Headers $admin).data
        if (@($report.daily).Count -ne 7 -or $report.sandbox.successfulPayments -lt 1 -or $report.sandbox.amountPaise -lt $basic.pricePaise) { throw "Analytics did not report the successful sandbox transaction." }
        Write-Host "PASS admin analytics and viewer denial"
    } finally {
        Invoke-RestMethod -Uri "$api/auth/logout" -Method Post -ContentType "application/json" -Body "{}" -WebSession $adminCookies | Out-Null
    }
} finally {
    Invoke-RestMethod -Uri "$api/auth/logout" -Method Post -ContentType "application/json" -Body "{}" -WebSession $viewerCookies | Out-Null
}
Write-Host "PASS Phase 4 live verification (synthetic test account and transactions retained for inspection)." -ForegroundColor Green
