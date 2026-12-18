import shutil
import subprocess
from pathlib import Path
import pytest
from app.transcode import process, MediaError

@pytest.mark.skipif(not shutil.which("ffmpeg") or not shutil.which("ffprobe"), reason="FFmpeg tools unavailable")
def test_real_hls_and_thumbnail(tmp_path):
    source = tmp_path / "test.mp4"
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i",
                    "testsrc2=size=1280x720:rate=25", "-t", "2", "-c:v", "libx264", "-threads", "2",
                    "-pix_fmt", "yuv420p", str(source)], check=True, timeout=30)
    out = tmp_path / "output"
    result = process(source, out)
    assert result["durationMs"] in range(1900, 2101)
    assert [r["height"] for r in result["renditions"]] == [360, 720]
    assert "RESOLUTION=1280x720" in (out / "master.m3u8").read_text()
    assert (out / "thumbnail.jpg").stat().st_size > 100
    for r in result["renditions"]:
        assert "#EXT-X-ENDLIST" in (out / r["playlist"]).read_text()
        for segment in r["segments"]:
            assert (out / segment).stat().st_size > 100
        subprocess.run(["ffprobe", "-v", "error", str(out / r["playlist"])], check=True, timeout=20)

def test_invalid_source(tmp_path):
    source = tmp_path / "bad.mp4"
    source.write_bytes(b"not an mp4")
    with pytest.raises(MediaError):
        process(source, tmp_path / "out")
