import base64
import hmac
import ipaddress
import logging
import os
import shutil
import socket
import subprocess
import tempfile
from collections import deque
from threading import Lock
from time import monotonic
import uuid
from pathlib import Path
from urllib.parse import urlparse
from zipfile import ZIP_STORED, ZipFile

import yt_dlp
from fastapi import BackgroundTasks, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, HttpUrl, field_validator
from starlette.concurrency import run_in_threadpool

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"))
logger = logging.getLogger("yyyclips")
yt_dlp_logger = logging.getLogger("yt_dlp")
yt_dlp_logger.setLevel(logging.DEBUG)
OWNER_BYPASS_TOKEN = os.getenv("OWNER_BYPASS_TOKEN", "")

app = FastAPI(title="yyyclips API", version="1.0.0")

configured_origins = os.getenv(
    "FRONTEND_ORIGINS", "https://yushus0706.github.io"
)
allowed_origins = [origin.strip().rstrip("/") for origin in configured_origins.split(",") if origin.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "X-Owner-Key"],
)

QUALITY_HEIGHTS = {"2160": 2160, "1440": 1440, "1080": 1080, "720": 720, "480": 480, "360": 360}
ALLOWED_FPS = {"source", "60", "30", "24"}
ALLOWED_BITRATES = {"320", "256", "192", "128", "96"}
MAX_DOWNLOAD_BYTES = 1024 * 1024 * 1024
DOWNLOADS_PER_IP = 5
DOWNLOAD_WINDOW_SECONDS = 24 * 60 * 60
_download_attempts: dict[str, deque[float]] = {}
_download_attempts_lock = Lock()
_last_attempts_cleanup = 0.0


class PreviewRequest(BaseModel):
    url: HttpUrl

    @field_validator("url")
    @classmethod
    def require_public_http_url(cls, value: HttpUrl) -> HttpUrl:
        parsed = urlparse(str(value))
        if parsed.scheme not in {"http", "https"} or not parsed.hostname:
            raise ValueError("Only public HTTP and HTTPS video URLs are supported.")
        if parsed.username or parsed.password:
            raise ValueError("URLs containing credentials are not supported.")
        hostname = parsed.hostname.rstrip(".").lower()
        if hostname in {"localhost", "localhost.localdomain"} or hostname.endswith(".local"):
            raise ValueError("Local network URLs are not supported.")
        try:
            addresses = {ipaddress.ip_address(hostname)}
        except ValueError:
            try:
                addresses = {
                    ipaddress.ip_address(result[4][0])
                    for result in socket.getaddrinfo(hostname, None, type=socket.SOCK_STREAM)
                }
            except (OSError, ValueError):
                raise ValueError("The video host could not be resolved.") from None
        if not addresses or any(not address.is_global for address in addresses):
            raise ValueError("Only publicly accessible video hosts are supported.")
        return value


class DownloadRequest(PreviewRequest):
    quality: str = Field(pattern=r"^(best|2160|1440|1080|720|480|360|audio)$")
    fps: str = Field(default="source", pattern=r"^(source|60|30|24)$")
    audio_bitrate: str = Field(default="192", pattern=r"^(320|256|192|128|96)$")


class BulkDownloadRequest(BaseModel):
    urls: list[str] = Field(min_length=1)
    quality: str = Field(pattern=r"^(best|2160|1440|1080|720|480|360|audio)$")
    fps: str = Field(default="source", pattern=r"^(source|60|30|24)$")
    audio_bitrate: str = Field(default="192", pattern=r"^(320|256|192|128|96)$")


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


def build_format_selector(quality: str, fps: str) -> str:
    height_filter = f"[height<={QUALITY_HEIGHTS[quality]}]" if quality in QUALITY_HEIGHTS else ""
    fps_filter = f"[fps<={fps}]" if fps != "source" else ""
    return f"bestvideo{height_filter}{fps_filter}+bestaudio/best{height_filter}{fps_filter}"


def prepare_cookie_file() -> str | None:
    secret_path = Path("/etc/secrets/cookies.txt")
    source_path: Path | None = secret_path if secret_path.is_file() else None

    encoded_cookies = os.getenv("COOKIES_BASE64")
    if source_path is None and encoded_cookies:
        source_path = Path("/tmp/source_cookies.txt")
        try:
            cookie_bytes = base64.b64decode("".join(encoded_cookies.split()), validate=True)
        except Exception as error:
            raise ValueError("COOKIES_BASE64 is not valid Base64 data.") from error
        source_path.parent.mkdir(parents=True, exist_ok=True)
        source_path.write_bytes(cookie_bytes)
        source_path.chmod(0o600)

    if source_path is None:
        return None

    temp_path = Path(f"/tmp/cookies_{uuid.uuid4().hex}.txt")
    temp_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        shutil.copyfile(source_path, temp_path)
        temp_path.chmod(0o600)
    except Exception:
        temp_path.unlink(missing_ok=True)
        raise

    if source_path == Path("/tmp/source_cookies.txt"):
        source_path.unlink(missing_ok=True)

    return str(temp_path)


def reserve_download_slot(client_ip: str) -> float:
    global _last_attempts_cleanup
    now = monotonic()
    cutoff = now - DOWNLOAD_WINDOW_SECONDS

    with _download_attempts_lock:
        if now - _last_attempts_cleanup >= 300:
            for tracked_ip, attempts in list(_download_attempts.items()):
                while attempts and attempts[0] <= cutoff:
                    attempts.popleft()
                if not attempts:
                    del _download_attempts[tracked_ip]
            _last_attempts_cleanup = now

        attempts = _download_attempts.setdefault(client_ip, deque())
        while attempts and attempts[0] <= cutoff:
            attempts.popleft()

        if len(attempts) >= DOWNLOADS_PER_IP:
            retry_after = max(1, int(attempts[0] + DOWNLOAD_WINDOW_SECONDS - now) + 1)
            raise HTTPException(
                status_code=429,
                detail="Download limit reached: 5 downloads per IP every 24 hours. Please try again later.",
                headers={"Retry-After": str(retry_after)},
            )

        attempts.append(now)
        return now


def has_owner_access(token: str | None) -> bool:
    return bool(
        OWNER_BYPASS_TOKEN
        and token
        and hmac.compare_digest(token.encode("utf-8"), OWNER_BYPASS_TOKEN.encode("utf-8"))
    )


def release_download_slot(client_ip: str, attempt: float) -> None:
    with _download_attempts_lock:
        attempts = _download_attempts.get(client_ip)
        if attempts is None:
            return
        try:
            attempts.remove(attempt)
        except ValueError:
            return
        if not attempts:
            del _download_attempts[client_ip]


def process_download(request: DownloadRequest, workdir: Path, cookie_file: str | None) -> tuple[Path, str]:
    source_template = str(workdir / "source.%(ext)s")
    is_audio = request.quality == "audio"
    options = {
        "format": "bestaudio/best" if is_audio else build_format_selector(request.quality, request.fps),
        "outtmpl": source_template,
        "merge_output_format": "mkv",
        "noplaylist": True,
        "extract_flat": False,
        "logger": yt_dlp_logger,
        "verbose": True,
        "quiet": False,
        "no_warnings": False,
        "js_runtimes": {"deno": {}},
        "socket_timeout": 20,
        "retries": 3,
        "extractor_retries": 3,
        "fragment_retries": 5,
        "skip_unavailable_fragments": True,
        "max_filesize": MAX_DOWNLOAD_BYTES,
        "restrictfilenames": True,
        "http_headers": {
            "Accept-Language": "en-US,en;q=0.9",
        },
    }
    try:
        import curl_cffi  # type: ignore
        options["impersonate"] = "chrome"
    except ImportError:
        logger.info("curl-cffi is unavailable; using yt-dlp's standard HTTP client")
    if cookie_file:
        options["cookiefile"] = cookie_file

    with yt_dlp.YoutubeDL(options) as downloader:
        downloader.download([str(request.url)])

    candidates = [
        path for path in workdir.glob("source.*")
        if path.is_file() and not path.name.endswith((".part", ".ytdl"))
    ]
    if not candidates:
        raise RuntimeError("The source video was not produced by the downloader.")
    source = max(candidates, key=lambda path: path.stat().st_size)
    output = workdir / ("yyy-download.mp3" if is_audio else "yyy-download.mp4")

    command = ["ffmpeg", "-y", "-nostdin", "-hide_banner", "-loglevel", "error", "-i", str(source)]
    if is_audio:
        command.extend(["-map", "0:a:0", "-vn", "-codec:a", "libmp3lame", "-b:a", f"{request.audio_bitrate}k"])
    else:
        command.extend([
            "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "copy", "-c:a", "aac",
            "-b:a", f"{request.audio_bitrate}k", "-movflags", "+faststart",
        ])
    command.extend(["-f", "mp3" if is_audio else "mp4", str(output)])
    result = subprocess.run(command, capture_output=True, text=True, timeout=600, check=False)
    if result.returncode:
        logger.error("FFmpeg processing failed: %s", result.stderr[-2000:])
        raise RuntimeError("The downloaded streams could not be converted to the requested format.")
    return output, "audio/mpeg" if is_audio else "video/mp4"


def extract_video_preview(url: str, cookie_file: str | None) -> dict[str, str | int | float | None]:
    options = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "skip_download": True,
        "socket_timeout": 20,
        "js_runtimes": {"deno": {}},
    }
    if cookie_file:
        options["cookiefile"] = cookie_file

    with yt_dlp.YoutubeDL(options) as downloader:
        info = downloader.extract_info(url, download=False)
    if not info:
        raise RuntimeError("No video information was returned by the source.")
    return {
        "title": info.get("title") or "Untitled video",
        "thumbnail": info.get("thumbnail"),
        "duration": info.get("duration"),
        "uploader": info.get("uploader") or info.get("channel"),
    }


@app.post("/api/preview")
async def preview_video(payload: PreviewRequest) -> dict[str, str | int | float | None]:
    cookie_file: str | None = None
    try:
        cookie_file = prepare_cookie_file()
        return await run_in_threadpool(extract_video_preview, str(payload.url), cookie_file)
    except Exception as error:
        logger.exception("Video preview request failed")
        raise HTTPException(status_code=422, detail="Could not load a preview for this link. You can still try downloading it.") from error
    finally:
        if cookie_file:
            Path(cookie_file).unlink(missing_ok=True)


@app.post("/api/download")
async def download_video(payload: DownloadRequest, background_tasks: BackgroundTasks, request: Request) -> FileResponse:
    client_ip = request.client.host if request.client else "unknown"
    owner_bypass = has_owner_access(request.headers.get("x-owner-key"))
    logger.info("Download request from client_ip=%s owner_bypass=%s", client_ip, owner_bypass)
    attempt = None if owner_bypass else reserve_download_slot(client_ip)
    workdir: Path | None = None
    cookie_file: str | None = None
    try:
        workdir = Path(tempfile.mkdtemp(prefix=f"yyy-download-{uuid.uuid4().hex}-", dir="/tmp"))
        cookie_file = prepare_cookie_file()
        output, media_type = await run_in_threadpool(process_download, payload, workdir, cookie_file)
        background_tasks.add_task(shutil.rmtree, workdir, ignore_errors=True)
        return FileResponse(
            path=output,
            media_type=media_type,
            filename=output.name,
            background=background_tasks,
        )
    except Exception as error:
        if workdir is not None:
            shutil.rmtree(workdir, ignore_errors=True)
        if attempt is not None:
            release_download_slot(client_ip, attempt)
        logger.exception("Download request failed")
        if isinstance(error, HTTPException):
            raise
        message = str(error)
        source_url = str(payload.url).lower()
        if "Unsupported URL" in message or "not a valid URL" in message:
            detail = "This site or link is not supported by the available extractor."
        elif "patreon.com" in source_url and ("Sign in" in message or "login required" in message.lower() or "private" in message.lower()):
            detail = "This Patreon post requires a login or paid membership. Only publicly accessible posts can be downloaded unless authorized cookies are configured on the backend."
        elif "twitter.com" in source_url or "x.com" in source_url:
            if "login" in message.lower() or "sign in" in message.lower() or "unauthorized" in message.lower():
                detail = "This X post could not be accessed. Try a public post URL or configure authorized X cookies on the backend."
            else:
                detail = "This X post is unavailable, private, removed, or restricted by the source."
        elif ("instagram.com" in source_url or "tiktok.com" in source_url) and ("login" in message.lower() or "sign in" in message.lower() or "private" in message.lower()):
            detail = "This post is private or requires login. Try a public link or configure authorized cookies on the backend."
        elif "max-filesize" in message.lower() or "file is larger" in message.lower():
            detail = "This video exceeds the 1 GB download limit."
        elif "timed out" in message.lower() or "timeout" in message.lower():
            detail = "The source took too long to respond. Please try again."
        elif "This video is unavailable" in message or "video unavailable" in message.lower():
            detail = "This video is unavailable, private, removed, or restricted in your region."
        elif "Sign in" in message or "login required" in message.lower():
            detail = "The source requires login. Add a valid cookies file to the backend or try a public link."
        elif "failed to extract any player response" in message.lower():
            detail = "This video source could not be processed right now. Please try again later."
        else:
            detail = "The download could not be completed. Please check the link and try again."
        raise HTTPException(status_code=422, detail=detail) from error
    finally:
        if cookie_file:
            Path(cookie_file).unlink(missing_ok=True)


@app.post("/api/bulk-download")
async def download_videos(payload: BulkDownloadRequest, background_tasks: BackgroundTasks, request: Request) -> FileResponse:
    client_ip = request.client.host if request.client else "unknown"
    owner_bypass = has_owner_access(request.headers.get("x-owner-key"))
    attempts: list[float] = []
    workdir: Path | None = None
    cookie_file: str | None = None
    if not owner_bypass and len(payload.urls) > 3:
        raise HTTPException(status_code=422, detail="Standard access supports up to 3 links per batch.")

    try:
        urls = [PreviewRequest(url=url).url for url in payload.urls]
        if not owner_bypass:
            for _ in urls:
                attempts.append(reserve_download_slot(client_ip))

        workdir = Path(tempfile.mkdtemp(prefix=f"yyy-bulk-{uuid.uuid4().hex}-", dir="/tmp"))
        cookie_file = prepare_cookie_file()
        archive = workdir / "yyy-bulk-download.zip"
        with ZipFile(archive, "w", compression=ZIP_STORED) as bundle:
            for index, url in enumerate(urls, start=1):
                item_dir = workdir / f"item-{index:02d}"
                item_dir.mkdir()
                item_request = DownloadRequest(
                    url=url,
                    quality=payload.quality,
                    fps=payload.fps,
                    audio_bitrate=payload.audio_bitrate,
                )
                output, _ = await run_in_threadpool(process_download, item_request, item_dir, cookie_file)
                bundle.write(output, arcname=f"{index:02d}-{output.name}")
                shutil.rmtree(item_dir, ignore_errors=True)

        background_tasks.add_task(shutil.rmtree, workdir, ignore_errors=True)
        return FileResponse(
            path=archive,
            media_type="application/zip",
            filename=archive.name,
            background=background_tasks,
        )
    except Exception as error:
        if workdir is not None:
            shutil.rmtree(workdir, ignore_errors=True)
        for attempt in attempts:
            release_download_slot(client_ip, attempt)
        logger.exception("Bulk download request failed")
        if isinstance(error, HTTPException):
            raise
        raise HTTPException(
            status_code=422,
            detail="The batch could not be completed. No ZIP was created; check each link and try again.",
        ) from error
    finally:
        if cookie_file:
            Path(cookie_file).unlink(missing_ok=True)