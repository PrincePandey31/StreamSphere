. "$PSScriptRoot/common.ps1"
Set-Location -LiteralPath $script:StreamSphereRoot
Import-StreamSphereEnvironment
Invoke-StreamSphereNative -Executable "docker.exe" -Arguments @("compose","up","-d","--wait","--wait-timeout","120")
Wait-StreamSphereHttp -Uri "http://127.0.0.1:9218/health/ready" -TimeoutSeconds 120
$powerShell = (Get-Process -Id $PID).Path
foreach ($service in @("api","media","web")) {
    $path = Join-Path $PSScriptRoot "start-$service.ps1"
    Start-Process -FilePath $powerShell -ArgumentList @("-NoLogo","-NoProfile","-NoExit","-ExecutionPolicy","Bypass","-File",('"' + $path + '"')) -WorkingDirectory $script:StreamSphereRoot
}
Write-Host "Services launched in separate PowerShell windows. Keep them open."
Write-Host "Web: http://localhost:3218 | API: http://127.0.0.1:5218 | Media: http://127.0.0.1:8218"
