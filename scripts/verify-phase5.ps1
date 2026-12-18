. "$PSScriptRoot/common.ps1"
Set-Location -LiteralPath $script:StreamSphereRoot
$compose = @("compose","-f","compose.yml","-f","compose.phase5.yml")
Wait-StreamSphereHttp -Uri "http://127.0.0.1:5218/ready" -TimeoutSeconds 90
Wait-StreamSphereHttp -Uri "http://127.0.0.1:8218/ready" -TimeoutSeconds 90
Wait-StreamSphereHttp -Uri "http://localhost:3218" -TimeoutSeconds 90
Invoke-StreamSphereNative -Executable "docker.exe" -Arguments ($compose + @("run","--rm","--no-deps","bootstrap","node","scripts/smoke-phase5.mjs"))
Write-Host "PASS Phase 5 live container verification." -ForegroundColor Green
