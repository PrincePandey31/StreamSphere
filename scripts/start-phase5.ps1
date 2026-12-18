. "$PSScriptRoot/common.ps1"
Set-Location -LiteralPath $script:StreamSphereRoot
$compose = @("compose","-f","compose.yml","-f","compose.phase5.yml")
Invoke-StreamSphereNative -Executable "docker.exe" -Arguments ($compose + @("up","-d","--no-build","--wait","--wait-timeout","180","api","worker","web","media"))
Invoke-StreamSphereNative -Executable "docker.exe" -Arguments ($compose + @("ps"))
Write-Host "StreamSphere: http://localhost:3218"
