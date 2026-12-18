. "$PSScriptRoot/common.ps1"
Set-Location -LiteralPath $script:StreamSphereRoot
Import-StreamSphereEnvironment
foreach ($tool in @("ffmpeg.exe","ffprobe.exe")) {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { throw "$tool missing from PATH." }
}
Invoke-StreamSphereNative -Executable "npm.cmd" -Arguments @("run","worker")
