Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$script:StreamSphereRoot = Split-Path -Parent $PSScriptRoot
function Invoke-StreamSphereNative {
    param([Parameter(Mandatory=$true)][string]$Executable,[string[]]$Arguments = @())
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Executable failed with exit code $LASTEXITCODE." }
}
function Import-StreamSphereEnvironment {
    $path = Join-Path $script:StreamSphereRoot ".env"
    if (-not (Test-Path -LiteralPath $path)) { throw "Missing .env. Run scripts/setup-phase1.ps1 first." }
    foreach ($line in [System.IO.File]::ReadAllLines($path)) {
        if ($line -match '^([A-Z][A-Z0-9_]*)=(.*)$') {
            [System.Environment]::SetEnvironmentVariable($Matches[1], $Matches[2], "Process")
        }
    }
    foreach ($key in @("DATABASE_URL","POSTGRES_PASSWORD","REDIS_PASSWORD","REDIS_URL","STORAGE_SECRET_KEY","JWT_SECRET","DEMO_PASSWORD")) {
        $value = [System.Environment]::GetEnvironmentVariable($key,"Process")
        if ([string]::IsNullOrWhiteSpace($value) -or $value.Contains("REPLACE_ME")) { throw "Missing or placeholder configuration: $key" }
    }
}
function New-StreamSphereSecret {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return ([System.BitConverter]::ToString($bytes)).Replace("-","").ToLowerInvariant()
}
function Wait-StreamSphereHttp {
    param([string]$Uri,[int]$TimeoutSeconds=90)
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    do {
        try {
            $response = Invoke-WebRequest -Uri $Uri -UseBasicParsing -TimeoutSec 3
            if ($response.StatusCode -eq 200) { return }
        } catch {}
        Start-Sleep -Seconds 2
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "Service did not become ready at $Uri. Review the service/container logs."
}
