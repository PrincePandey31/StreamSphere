. "$PSScriptRoot/common.ps1"
Set-Location -LiteralPath $script:StreamSphereRoot
Import-StreamSphereEnvironment
. "$PSScriptRoot/media-path.ps1"
& "$PSScriptRoot/verify-phase1.ps1"
# Use the same-origin proxy used by the browser, real private object storage and live worker.
$api = "http://localhost:3218/api/v1"
$headers = @{}
$login = Invoke-RestMethod -Uri "$api/auth/login" -Method Post -ContentType "application/json" -Body (@{email="admin@streamsphere.example";password=$env:DEMO_PASSWORD}|ConvertTo-Json -Compress) -SessionVariable cookies
$headers.Authorization = "Bearer $($login.data.accessToken)"
$fixture = Join-Path ([IO.Path]::GetTempPath()) ("streamsphere-" + [guid]::NewGuid().ToString("N") + ".mp4")
$slug = "phase3-verify-" + [guid]::NewGuid().ToString("N")
$titleId = $null
try {
    $category = @((Invoke-RestMethod "$api/studio/categories" -Headers $headers).data)[0]
    $title = Invoke-RestMethod -Uri "$api/studio/contents" -Method Post -Headers $headers -ContentType "application/json" -Body (@{slug=$slug;title="Phase 3 synthetic $slug";description="Generated test pattern. No third-party footage.";type="MOVIE";accessTier="FREE";categoryId=$category.id}|ConvertTo-Json -Compress)
    $titleId = $title.data.id
    Invoke-StreamSphereNative -Executable "ffmpeg.exe" -Arguments @("-hide_banner","-loglevel","error","-f","lavfi","-i","testsrc2=size=1280x720:rate=25","-t","2","-c:v","libx264","-threads","2","-pix_fmt","yuv420p","-y",$fixture)
    $asset = Invoke-RestMethod -Uri "$api/studio/contents/$titleId/assets" -Method Post -ContentType "video/mp4" -Headers $headers -InFile $fixture -TimeoutSec 90
    $again = Invoke-RestMethod -Uri "$api/studio/contents/$titleId/assets" -Method Post -ContentType "video/mp4" -Headers $headers -InFile $fixture -TimeoutSec 90
    if ($asset.data.id -ne $again.data.id) { throw "Duplicate upload did not reuse the asset." }
    Write-Host "PASS upload and duplicate detection through web proxy"
    $deadline = [DateTime]::UtcNow.AddSeconds(150)
    do {
        $result = Invoke-RestMethod -Uri "$api/studio/contents?q=$slug" -Headers $headers
        $item = @($result.data.items | Where-Object {$_.id -eq $titleId})[0]
        $a = @($item.assets | Where-Object {$_.id -eq $asset.data.id})[0]
        if ($a.status -eq "FAILED") { throw "Processing failed: $($a.jobs[0].lastErrorCode). See worker output." }
        if ($a.status -eq "READY") { break }
        Start-Sleep -Seconds 2
    } while ([DateTime]::UtcNow -lt $deadline)
    if ($a.status -ne "READY" -or @($a.renditions).Count -ne 2 -or @($a.thumbnails).Count -ne 1) { throw "Worker did not generate two HLS renditions and a thumbnail. Check worker terminal." }
    Write-Host "PASS processing, HLS renditions and thumbnail records"
    Invoke-RestMethod -Uri "$api/studio/contents/$titleId/publication" -Method Patch -Headers $headers -ContentType "application/json" -Body '{"status":"PUBLISHED"}' | Out-Null
    if ((Invoke-RestMethod "$api/catalog?q=$slug").data.total -ne 1) { throw "Published title not found." }
    $device = (Invoke-RestMethod -Uri "$api/devices" -Headers $headers -Method Post -ContentType "application/json" -Body (@{externalId=[guid]::NewGuid().ToString();label="Phase 3 verification"}|ConvertTo-Json)).data
    $stream = $null
    try {
        $stream = (Invoke-RestMethod -Uri "$api/playback" -Headers $headers -Method Post -ContentType "application/json" -Body (@{contentId=$titleId;deviceId=$device.id}|ConvertTo-Json)).data
        $origin = "http://localhost:3218"
        function Get-StreamSphereChild([string]$url) {
            $r = Invoke-WebRequest -UseBasicParsing -Uri ($origin + $url)
            $body = [Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray())
            $child = @($body -split "`n" | Where-Object { $_ -like "/api/v1/playback/*" })[0]
            if (!$child) { throw "Missing signed HLS child URL." }
            return $child.Trim()
        }
        $variant = Get-StreamSphereChild $stream.url
        $segment = Get-StreamSphereChild $variant
        $media = Invoke-WebRequest -UseBasicParsing -Uri ($origin + $segment)
        if ($media.RawContentLength -lt 100) { throw "Empty video segment." }
        Invoke-RestMethod -Method Put -Uri "$api/playback/$($stream.id)/progress" -Headers $headers -ContentType "application/json" -Body (@{positionMs=500;revision=$stream.revision}|ConvertTo-Json) | Out-Null
        Invoke-RestMethod -Method Delete -Uri "$api/playback/$($stream.id)" -Headers $headers | Out-Null
        $denied = $false
        try { Invoke-WebRequest -UseBasicParsing -Uri ($origin + $segment) | Out-Null } catch { if ($_.Exception.Response) { $denied = [int]$_.Exception.Response.StatusCode -eq 403 } }
        if (!$denied) { throw "Ended stream did not return 403." }
        Write-Host "PASS signed HLS, progress and ended-session denial"
    } finally {
        if ($stream) { Invoke-RestMethod -Method Delete -Uri "$api/playback/$($stream.id)" -Headers $headers | Out-Null }
        Invoke-RestMethod -Method Delete -Uri "$api/devices/$($device.id)" -Headers $headers | Out-Null
    }
    Invoke-RestMethod -Uri "$api/studio/contents/$titleId/publication" -Method Patch -Headers $headers -ContentType "application/json" -Body '{"status":"DRAFT"}' | Out-Null
    if ((Invoke-RestMethod "$api/catalog?q=$slug").data.total -ne 0) { throw "Draft title was public." }
    Write-Host "PASS publication and unpublication (verification asset retained as private draft)"
} finally {
    if ($titleId) {
        try { Invoke-RestMethod -Uri "$api/studio/contents/$titleId/publication" -Method Patch -Headers $headers -ContentType "application/json" -Body '{"status":"DRAFT"}' | Out-Null } catch { Write-Warning "Review verification title publication in Studio." }
    }
    Remove-Item -LiteralPath $fixture -Force -ErrorAction SilentlyContinue
    try { Invoke-RestMethod -Uri "$api/auth/logout" -Method Post -ContentType "application/json" -Body "{}" -WebSession $cookies | Out-Null } catch { Write-Warning "Could not sign out verification session." }
}
Write-Host "PASS Phase 3 live verification." -ForegroundColor Green
