. "$PSScriptRoot/common.ps1"
Set-Location -LiteralPath $script:StreamSphereRoot
if (!(Test-Path -LiteralPath ".env")) { throw "Existing Phase 4 .env required. Preserve the original infrastructure credentials." }
Import-StreamSphereEnvironment
Invoke-StreamSphereNative -Executable "docker.exe" -Arguments @("compose","version")
# Use one build for all app processes. Do not change existing volume names or remove data.
$compose = @("compose","-f","compose.yml","-f","compose.phase5.yml")
Invoke-StreamSphereNative -Executable "docker.exe" -Arguments ($compose + @("config","--quiet"))
Invoke-StreamSphereNative -Executable "docker.exe" -Arguments ($compose + @("up","-d","--wait","--wait-timeout","120","db","redis","storage"))
Wait-StreamSphereHttp -Uri "http://127.0.0.1:9218/health/ready" -TimeoutSeconds 120
Invoke-StreamSphereNative -Executable "docker.exe" -Arguments ($compose + @("build","api"))
Invoke-StreamSphereNative -Executable "docker.exe" -Arguments ($compose + @("run","--rm","--no-deps","bootstrap"))
Write-Host "Phase 5 images built and migrations applied. Run scripts/start-phase5.ps1." -ForegroundColor Green
