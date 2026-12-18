. "$PSScriptRoot/common.ps1"
Set-Location -LiteralPath $script:StreamSphereRoot
Import-StreamSphereEnvironment
& "$PSScriptRoot/verify-phase1.ps1"
# Use the same-origin proxy used by the browser, real private object storage and live worker.
$api = "http://localhost:3218/api/v1"
$headers = @{}
$login = Invoke-RestMethod -Uri "$api/auth/login" -Method Post -ContentType "application/json" -Body (@{email="admin@streamsphere.example";password=$env:DEMO_PASSWORD}|ConvertTo-Json -Compress) -SessionVariable cookies
$headers.Authorization = "Bearer $($login.data.accessToken)"
$fixture = Join-Path ([IO.Path]::GetTempPath()) ("streamsphere-" + [guid]::NewGuid().ToString("N") + ".mp4")
$slug = "phase2-verify-" + [guid]::NewGuid().ToString("N")
$titleId = $null
try {
    $category = @((Invoke-RestMethod "$api/studio/categories" -Headers $headers).data)[0]
    $title = Invoke-RestMethod -Uri "$api/studio/contents" -Method Post -Headers $headers -ContentType "application/json" -Body (@{slug=$slug;title="Phase 2 synthetic $slug";description="Generated test pattern. No third-party footage.";type="MOVIE";accessTier="FREE";categoryId=$category.id}|ConvertTo-Json -Compress)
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
Write-Host "PASS Phase 2 live verification." -ForegroundColor Green
