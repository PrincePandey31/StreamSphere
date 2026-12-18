param([switch]$SkipTests)
. "$PSScriptRoot/common.ps1"
Set-Location -LiteralPath $script:StreamSphereRoot
foreach ($tool in @("ffmpeg.exe","ffprobe.exe")) {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
        throw "$tool missing. Install FFmpeg with winget install --id Gyan.FFmpeg -e, then reopen PowerShell."
    }
}
$encoders = & ffmpeg.exe -hide_banner -encoders 2>&1 | Out-String
if ($LASTEXITCODE -ne 0 -or $encoders -notmatch "libx264") { throw "FFmpeg must include the libx264 encoder." }
Import-StreamSphereEnvironment
# Reuse the tested setup; existing secrets, volumes and seeded accounts are retained.
& "$PSScriptRoot/setup-phase1.ps1" -SkipTests
if (-not $SkipTests) { & "$PSScriptRoot/test-phase2.ps1" }
Write-Host "Phase 2 setup complete. Run scripts/start-phase2.ps1." -ForegroundColor Green
