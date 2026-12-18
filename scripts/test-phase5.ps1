. "$PSScriptRoot/common.ps1"
Set-Location -LiteralPath $script:StreamSphereRoot
Import-StreamSphereEnvironment
$compose = @("compose","-f","compose.yml","-f","compose.phase5.yml")
$exists = & docker.exe @compose exec -T db psql -U $env:POSTGRES_USER -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='streamsphere_test'"
if ($LASTEXITCODE -ne 0) { throw "Unable to query database container." }
if (($exists | Out-String).Trim() -ne "1") {
    Invoke-StreamSphereNative -Executable "docker.exe" -Arguments ($compose + @("exec","-T","db","createdb","-U",$env:POSTGRES_USER,"streamsphere_test"))
}
# Explicit sh invocation, so no executable bit dependency on Windows.
Invoke-StreamSphereNative -Executable "docker.exe" -Arguments ($compose + @("run","--rm","--no-deps","bootstrap","sh","scripts/test-phase5.sh"))
Write-Host "PASS Phase 5 regression checks." -ForegroundColor Green
