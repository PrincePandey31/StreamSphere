. "$PSScriptRoot/common.ps1"
Set-Location -LiteralPath $script:StreamSphereRoot
Invoke-StreamSphereNative -Executable "docker.exe" -Arguments @("compose","-f","compose.yml","-f","compose.phase5.yml","stop","web","api","worker","media")
Write-Host "Application stopped; infrastructure and all volumes retained."
