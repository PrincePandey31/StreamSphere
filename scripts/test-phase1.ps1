param([switch]$SkipDatabase)
. "$PSScriptRoot/common.ps1"
Set-Location -LiteralPath $script:StreamSphereRoot
Import-StreamSphereEnvironment
Invoke-StreamSphereNative -Executable "npm.cmd" -Arguments @("run","lint")
Invoke-StreamSphereNative -Executable "npm.cmd" -Arguments @("run","typecheck")
Invoke-StreamSphereNative -Executable "npm.cmd" -Arguments @("test")
$venv = Join-Path $script:StreamSphereRoot ".venv/Scripts/python.exe"
Push-Location "services/media-engine"
try { Invoke-StreamSphereNative -Executable $venv -Arguments @("-m","pytest","-q") } finally { Pop-Location }
if (-not $SkipDatabase) {
    $exists = & docker.exe compose exec -T db psql -U $env:POSTGRES_USER -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='streamsphere_test'"
    if ($LASTEXITCODE -ne 0) { throw "Unable to query database container." }
    if (($exists | Out-String).Trim() -ne "1") {
        Invoke-StreamSphereNative -Executable "docker.exe" -Arguments @("compose","exec","-T","db","createdb","-U",$env:POSTGRES_USER,"streamsphere_test")
    }
    $original = $env:DATABASE_URL
    $savedTest = [Environment]::GetEnvironmentVariable("TEST_DATABASE_URL","Process")
    try {
        $testUri = [System.UriBuilder]::new($original)
        $testUri.Path = "/streamsphere_test"
        $env:TEST_DATABASE_URL = $testUri.Uri.AbsoluteUri
        $env:DATABASE_URL = $env:TEST_DATABASE_URL
        Invoke-StreamSphereNative -Executable "npm.cmd" -Arguments @("run","db:migrate")
        Invoke-StreamSphereNative -Executable "npm.cmd" -Arguments @("run","test:db")
    } finally {
        $env:DATABASE_URL = $original
        [Environment]::SetEnvironmentVariable("TEST_DATABASE_URL",$savedTest,"Process")
    }
}
Write-Host "PASS Phase 1 selected tests." -ForegroundColor Green
