. "$PSScriptRoot/common.ps1"
Set-Location -LiteralPath $script:StreamSphereRoot
Import-StreamSphereEnvironment
Invoke-StreamSphereNative -Executable "npm.cmd" -Arguments @("run","dev:api")
