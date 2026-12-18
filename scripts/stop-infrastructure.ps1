. "$PSScriptRoot/common.ps1"
Set-Location -LiteralPath $script:StreamSphereRoot
Import-StreamSphereEnvironment
Invoke-StreamSphereNative -Executable "docker.exe" -Arguments @("compose","stop")
Write-Host "Only StreamSphere containers have been stopped. Close the three service terminals with Ctrl+C. Named volumes remain."
