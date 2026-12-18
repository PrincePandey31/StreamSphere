"""Bounded local MP4 processing. Invoked by the trusted queue worker, not an HTTP upload route."""
import json
import math
import os
from pathlib import Path
import subprocess
import sys

MAX_BYTES = 32 * 1024 * 1024
MAX_DURATION = 120
FFMPEG = os.getenv("FFMPEG_PATH", "ffmpeg")
FFPROBE = os.getenv("FFPROBE_PATH", "ffprobe")


class MediaError(Exception):
    pass


def execute(args, timeout):
    try:
        return subprocess.run(args, check=True, capture_output=True, text=True,
                              timeout=timeout, stdin=subprocess.DEVNULL).stdout
    except (subprocess.SubprocessError, OSError) as exc:
        raise MediaError("PROCESSING_FAILED") from exc


def inspect(source):
    if not source.is_file() or not 12 <= source.stat().st_size <= MAX_BYTES:
        raise MediaError("INVALID_MEDIA")
    with source.open("rb") as stream:
        if stream.read(12)[4:8] != b"ftyp":
            raise MediaError("INVALID_MEDIA")
    try:
        data = json.loads(execute([FFPROBE, "-v", "error", "-protocol_whitelist", "file,pipe",
                                   "-enable_drefs", "0", "-f", "mov", "-show_entries",
                                   "format=duration:stream=codec_type,width,height",
                                   "-of", "json", str(source)], 30))
        streams = [s for s in data["streams"] if s["codec_type"] == "video"]
        width, height = int(streams[0]["width"]), int(streams[0]["height"])
        duration = float(data["format"]["duration"])
        if not (math.isfinite(duration) and 0.25 <= duration <= MAX_DURATION and
                144 <= height <= 1080 and 144 <= width <= 1920):
            raise ValueError()
    except (KeyError, IndexError, ValueError, TypeError) as exc:
        raise MediaError("MEDIA_LIMIT_OR_INVALID") from exc
    return width, height, duration


def process(source: Path, out: Path):
    source, out = source.resolve(), out.resolve()
    width, height, duration = inspect(source)
    out.mkdir(parents=True, exist_ok=False)
    threads = max(1, min(2, int(os.getenv("MEDIA_PROCESSOR_THREADS", "2"))))
    # Select at most two levels and never upscale. Disable autorotation so geometry is predictable.
    levels = [value for value in (360, 720) if value <= height] or [height // 2 * 2]
    renditions = []
    common = [FFMPEG, "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-max_alloc",
              "134217728", "-protocol_whitelist", "file,pipe", "-enable_drefs", "0",
              "-threads", str(threads), "-noautorotate", "-f", "mov", "-i", str(source),
              "-map", "0:v:0", "-map_metadata", "-1", "-map_chapters", "-1", "-sn", "-dn"]
    for h in levels:
        bitrate = 700 if h <= 360 else 1800
        w = max(2, int(width * h / height) // 2 * 2)
        pattern = out / f"v{h}-%05d.ts"
        name = f"v{h}.m3u8"
        execute(common + ["-map", "0:a:0?", "-t", str(MAX_DURATION), "-vf",
                          f"scale={w}:{h},setsar=1,fps=25", "-filter_threads", str(threads),
                          "-c:v", "libx264", "-threads", str(threads), "-preset", "veryfast",
                          "-pix_fmt", "yuv420p", "-b:v", f"{bitrate}k", "-maxrate",
                          f"{bitrate}k", "-bufsize", f"{bitrate*2}k", "-g", "100",
                          "-keyint_min", "100", "-sc_threshold", "0", "-c:a", "aac", "-b:a",
                          "96k", "-f", "hls", "-hls_time", "4", "-hls_playlist_type", "vod",
                          "-hls_flags", "independent_segments", "-hls_segment_filename",
                          str(pattern), str(out / name)], 180)
        lines = (out / name).read_text().splitlines()
        segments = [line for line in lines if line and not line.startswith("#")]
        if not segments or "#EXT-X-ENDLIST" not in lines or any(
                not (out / s).is_file() or Path(s).name != s for s in segments):
            raise MediaError("INVALID_HLS")
        renditions.append({"height": h, "width": w, "bitrateKbps": bitrate,
                           "playlist": name, "segments": segments})
    thumbnail_ms = int(min(duration / 2, 1) * 1000)
    execute(common + ["-ss", str(thumbnail_ms / 1000), "-frames:v", "1", "-an",
                      "-vf", "scale=320:-2", "-filter_threads", str(threads), "-threads", "1",
                      "-q:v", "3", str(out / "thumbnail.jpg")], 60)
    if not (out / "thumbnail.jpg").is_file():
        raise MediaError("THUMBNAIL_FAILED")
    master = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-INDEPENDENT-SEGMENTS\n"
    for item in renditions:
        master += (f'#EXT-X-STREAM-INF:BANDWIDTH={(item["bitrateKbps"]+160)*1000},'
                   f'RESOLUTION={item["width"]}x{item["height"]}\n{item["playlist"]}\n')
    (out / "master.m3u8").write_text(master, encoding="ascii")
    result = {"durationMs": round(duration * 1000), "renditions": renditions,
              "thumbnail": "thumbnail.jpg", "offsetMs": thumbnail_ms}
    (out / "manifest.json").write_text(json.dumps(result), encoding="utf-8")
    return result


if __name__ == "__main__":
    try:
        if len(sys.argv) != 3:
            raise MediaError("INVALID_ARGUMENTS")
        process(Path(sys.argv[1]), Path(sys.argv[2]))
    except (MediaError, ValueError, OSError):
        # Never propagate FFmpeg diagnostics or filesystem paths to public error fields.
        print("Media processing failed", file=sys.stderr)
        sys.exit(1)
