param([ValidateSet("true","false")][string]$Mode="true")
. "$PSScriptRoot/common.ps1"
$path = Join-Path $script:StreamSphereRoot ".env"
if (!(Test-Path -LiteralPath $path -PathType Leaf)) { throw "Run setup-phase1.ps1 first to create .env." }
$lines = @([IO.File]::ReadAllLines($path) | Where-Object { $_ -notmatch '^\s*SANDBOX_PAYMENTS_ENABLED\s*=' })
$lines += "SANDBOX_PAYMENTS_ENABLED=$Mode"
[IO.File]::WriteAllLines($path,[string[]]$lines,([Text.UTF8Encoding]::new($false)))
$env:SANDBOX_PAYMENTS_ENABLED=$Mode
Write-Host "Sandbox payments set to $Mode. Restart only the StreamSphere API to apply changes. No real payment provider is configured."
