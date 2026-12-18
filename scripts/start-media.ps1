. "$PSScriptRoot/common.ps1"
Set-Location -LiteralPath $script:StreamSphereRoot
Import-StreamSphereEnvironment
$venv = Join-Path $script:StreamSphereRoot ".venv/Scripts/python.exe"
Set-Location "services/media-engine"
Invoke-StreamSphereNative -Executable $venv -Arguments @("-m","uvicorn","app.main:app","--host","127.0.0.1","--port",$env:MEDIA_ENGINE_PORT)
