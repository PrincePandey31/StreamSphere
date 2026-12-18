param([switch]$SkipDatabase)
. "$PSScriptRoot/common.ps1"
Set-Location -LiteralPath $script:StreamSphereRoot
Import-StreamSphereEnvironment
foreach ($tool in @("ffmpeg.exe","ffprobe.exe")) {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { throw "$tool missing from PATH." }
}
& "$PSScriptRoot/test-phase1.ps1" -SkipDatabase:$SkipDatabase
Invoke-StreamSphereNative -Executable "npm.cmd" -Arguments @("run","build")
Write-Host "PASS Phase 2 selected tests and production build." -ForegroundColor Green
