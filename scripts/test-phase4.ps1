param([switch]$SkipDatabase)
. "$PSScriptRoot/common.ps1"
Set-Location -LiteralPath $script:StreamSphereRoot
. "$PSScriptRoot/media-path.ps1"
& "$PSScriptRoot/test-phase2.ps1" -SkipDatabase:$SkipDatabase
Write-Host "PASS Phase 4 selected tests." -ForegroundColor Green
