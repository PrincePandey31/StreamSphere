$env:Path = ((($env:Path + ";" + [Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [Environment]::GetEnvironmentVariable("Path","User")) -split ";") | Where-Object { $_.Trim() } | Select-Object -Unique) -join ";"
if (!(Get-Command ffmpeg.exe -ErrorAction SilentlyContinue) -or !(Get-Command ffprobe.exe -ErrorAction SilentlyContinue)) {
    foreach ($root in @("P:\FFmpeg","$env:LOCALAPPDATA\Microsoft\WinGet\Packages","C:\Program Files\FFmpeg")) {
        if (!(Test-Path -LiteralPath $root)) { continue }
        $tool = Get-ChildItem -LiteralPath $root -Filter ffmpeg.exe -File -Recurse -ErrorAction SilentlyContinue |
            Where-Object { Test-Path -LiteralPath (Join-Path $_.DirectoryName "ffprobe.exe") } | Select-Object -First 1
        if ($tool) { $env:Path = $tool.DirectoryName + ";" + $env:Path; break }
    }
}
Get-Command ffmpeg.exe,ffprobe.exe -ErrorAction Stop | Select-Object Name,Source
