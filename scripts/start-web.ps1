. "$PSScriptRoot/common.ps1"
Set-Location -LiteralPath $script:StreamSphereRoot
Import-StreamSphereEnvironment
$env:STREAMSPHERE_API_ORIGIN = "http://127.0.0.1:$env:API_PORT"
$env:NEXT_TELEMETRY_DISABLED = "1"
Invoke-StreamSphereNative -Executable "npm.cmd" -Arguments @("run","dev:web")
