. "$PSScriptRoot/common.ps1"
Set-Location -LiteralPath $script:StreamSphereRoot
Import-StreamSphereEnvironment
foreach ($tool in @("ffmpeg.exe","ffprobe.exe")) {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { throw "$tool missing from PATH." }
}
& "$PSScriptRoot/start-phase1.ps1"
$powerShell = (Get-Process -Id $PID).Path
$path = Join-Path $PSScriptRoot "start-worker.ps1"
Start-Process -FilePath $powerShell -ArgumentList @("-NoLogo","-NoProfile","-NoExit","-ExecutionPolicy","Bypass","-File",('"' + $path + '"')) -WorkingDirectory $script:StreamSphereRoot
Write-Host "Phase 2 worker launched. Keep all four service windows open."
