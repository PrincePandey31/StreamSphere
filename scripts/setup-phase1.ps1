param([switch]$SkipTests)
. "$PSScriptRoot/common.ps1"
Set-Location -LiteralPath $script:StreamSphereRoot
Write-Host "StreamSphere Phase 1 setup - $script:StreamSphereRoot" -ForegroundColor Cyan

foreach ($command in @("node.exe","npm.cmd","docker.exe","git.exe")) {
    if (-not (Get-Command $command -ErrorAction SilentlyContinue)) { throw "Install $command and reopen PowerShell." }
}
$nodeMajor = [int]((& node.exe -p "process.versions.node.split('.')[0]").Trim())
if ($nodeMajor -lt 22) { throw "Node.js 22 or newer is required." }
Invoke-StreamSphereNative -Executable "docker.exe" -Arguments @("compose","version")
$dockerType = & docker.exe info --format "{{.OSType}}"
if ($LASTEXITCODE -ne 0 -or ($dockerType | Out-String).Trim() -ne "linux") { throw "Start Docker Desktop in Linux container mode." }
$python = Get-Command "py.exe" -ErrorAction SilentlyContinue
if ($python) {
    $pythonExe = $python.Source
    $pythonArgs = @("-3.12")
    $installed = & $pythonExe -0p
    if ($LASTEXITCODE -ne 0 -or ($installed | Out-String) -notmatch "3\.12") { $pythonArgs = @("-3") }
} else {
    $python = Get-Command "python.exe" -ErrorAction SilentlyContinue
    if (-not $python) { throw "Install Python 3.12 (recommended), or 3.11/3.13." }
    $pythonExe = $python.Source
    $pythonArgs = @()
}
Invoke-StreamSphereNative -Executable $pythonExe -Arguments ($pythonArgs + @("-c","import sys; assert (3,11) <= sys.version_info[:2] <= (3,13), 'Use Python 3.11-3.13'; print(sys.version)"))

if (-not (Test-Path -LiteralPath ".env")) {
    $db = New-StreamSphereSecret
    $redis = New-StreamSphereSecret
    $storage = (New-StreamSphereSecret).Substring(0,40)
    $jwt = New-StreamSphereSecret
    $demo = New-StreamSphereSecret
    $lines = @(
      "POSTGRES_USER=streamsphere","POSTGRES_PASSWORD=$db","POSTGRES_DB=streamsphere",
      "DATABASE_URL=postgresql://streamsphere:${db}@127.0.0.1:55418/streamsphere?schema=public",
      "REDIS_PASSWORD=$redis","REDIS_URL=redis://:${redis}@127.0.0.1:56318",
      "STORAGE_ACCESS_KEY=streamsphere","STORAGE_SECRET_KEY=$storage","STORAGE_HOST=127.0.0.1","STORAGE_PORT=9218","STORAGE_BUCKET=streamsphere-private",
      "API_PORT=5218","WEB_ORIGIN=http://localhost:3218","JWT_SECRET=$jwt","ACCESS_TOKEN_SECONDS=300",
      "REFRESH_TOKEN_DAYS=7","COOKIE_SECURE=false","DEMO_PASSWORD=$demo","MEDIA_ENGINE_PORT=8218"
    )
    [System.IO.File]::WriteAllLines((Join-Path $script:StreamSphereRoot ".env"),$lines,([System.Text.UTF8Encoding]::new($false)))
    Write-Host "Generated local secrets in .env (excluded from Git)."
} else { Write-Host "Using existing .env; credentials are preserved." }
Import-StreamSphereEnvironment
$env:NEXT_TELEMETRY_DISABLED = "1"

# Compose only creates or updates resources belonging to this project.
Invoke-StreamSphereNative -Executable "docker.exe" -Arguments @("compose","up","-d","--wait","--wait-timeout","120")
Wait-StreamSphereHttp -Uri "http://127.0.0.1:9218/health/ready" -TimeoutSeconds 120
Invoke-StreamSphereNative -Executable "npm.cmd" -Arguments @("ci","--include=optional","--no-audit","--no-fund")
Invoke-StreamSphereNative -Executable "npm.cmd" -Arguments @("run","db:generate")
Invoke-StreamSphereNative -Executable "npm.cmd" -Arguments @("run","db:migrate")
Invoke-StreamSphereNative -Executable "npm.cmd" -Arguments @("run","db:seed")
if (-not (Test-Path -LiteralPath ".venv/Scripts/python.exe")) {
    Invoke-StreamSphereNative -Executable $pythonExe -Arguments ($pythonArgs + @("-m","venv",".venv"))
}
Invoke-StreamSphereNative -Executable (Join-Path $script:StreamSphereRoot ".venv/Scripts/python.exe") -Arguments @("-m","pip","install","-r","services/media-engine/requirements.txt")
if (-not $SkipTests) { & "$PSScriptRoot/test-phase1.ps1" }
Write-Host "Phase 1 setup completed. Run scripts/start-phase1.ps1, then scripts/verify-phase1.ps1." -ForegroundColor Green
