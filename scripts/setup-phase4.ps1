. "$PSScriptRoot/common.ps1"
Set-Location -LiteralPath $script:StreamSphereRoot
. "$PSScriptRoot/media-path.ps1"
# Preserve explicitly configured opt-out. This local installer enables the simulator for new Phase 4 upgrades.
if (!(Test-Path -LiteralPath ".env")) { throw "Existing .env required. Complete Phase 1 setup first." }
if (-not (@([IO.File]::ReadAllLines((Join-Path $script:StreamSphereRoot ".env"))) -match '^\s*SANDBOX_PAYMENTS_ENABLED\s*=')) {
    & "$PSScriptRoot/set-sandbox-payments.ps1" -Mode true
}
& "$PSScriptRoot/setup-phase2.ps1"
Write-Host "PASS Phase 4 setup and regression checks." -ForegroundColor Green
