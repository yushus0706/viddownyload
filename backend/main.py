import base64
import hmac
import ipaddress
import json
import logging
import os
import re
import shutil
import socket
import subprocess
import tempfile
import uuid
from collections import OrderedDict, deque
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from threading import Lock, Thread
from time import monotonic, time
from typing import Any, Literal
from urllib.parse import urljoin, urlparse
from zipfile import ZIP_STORED, ZipFile

import httpx
import yt_dlp
from fastapi import BackgroundTasks, FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field, HttpUrl, field_validator
from starlette.concurrency import run_in_threadpool

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"))
logger = logging.getLogger("yyyclips")

# Quiet yt-dlp by default to avoid heavy stdout I/O overhead on Render.
yt_dlp_logger = logging.getLogger("yt_dlp")
yt_dlp_logger.setLevel(os.getenv("YTDLP_LOG_LEVEL", "WARNING"))

OWNER_BYPASS_TOKEN = os.getenv("OWNER_BYPASS_TOKEN", "")
TURNSTILE_SITE_KEY = os.getenv("TURNSTILE_SITE_KEY", "").strip()
TURNSTILE_SECRET_KEY = os.getenv("TURNSTILE_SECRET_KEY", "").strip()
TURNSTILE_ENABLED = bool(TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY)

QUALITY_HEIGHTS = {"2160": 2160, "1440": 1440, "1080": 1080, "720": 720, "480": 480, "360": 360}
MAX_DOWNLOAD_BYTES = int(os.getenv("MAX_DOWNLOAD_BYTES", str(1024 * 1024 * 1024)))
MAX_THUMBNAIL_BYTES = 8 * 1024 * 1024
DOWNLOADS_PER_IP = int(os.getenv("DOWNLOADS_PER_IP", "5"))
LIVE_USES_PER_IP = int(os.getenv("LIVE_USES_PER_IP", "6"))
LIVE_MAX_SECONDS_STANDARD = int(os.getenv("LIVE_MAX_SECONDS_STANDARD", "900"))
LIVE_MAX_SECONDS_OWNER = None  # Unlimited duration for owner key holders
MAX_STANDARD_BULK = int(os.getenv("MAX_STANDARD_BULK", "3"))
DOWNLOAD_WINDOW_SECONDS = 24 * 60 * 60
BULK_MAX_WORKERS = int(os.getenv("BULK_MAX_WORKERS", "3"))
CONCURRENT_FRAGMENTS = int(os.getenv("CONCURRENT_FRAGMENTS", "8"))
HTTP_CHUNK_SIZE = int(os.getenv("HTTP_CHUNK_SIZE", str(10 * 1024 * 1024)))
PREVIEW_CACHE_TTL = 600
PREVIEW_CACHE_MAX = 256
JOB_TTL_SECONDS = 900
STATS_PATH = Path(os.getenv("STATS_PATH", "/tmp/yyyclips_stats.json"))
FASTSTART_MAX_BYTES = 180 * 1024 * 1024

HASHTAG_RE = re.compile(r"#[\w\u00C0-\u024F\u0900-\u097F]+")

app = FastAPI(title="yyyclips API", version="2.0.0")

configured_origins = os.getenv(
    "FRONTEND_ORIGINS",
    "https://yushus0706.github.io,https://yyyclips.com,https://www.yyyclips.com",
)
allowed_origins = [
    origin.strip().rstrip("/")
    for origin in configured_origins.split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "X-Owner-Key", "X-Turnstile-Token"],
    expose_headers=["Content-Disposition", "Content-Length", "X-RateLimit-Limit", "X-RateLimit-Remaining", "Retry-After"],
)

# Rate-limit state (preserved from v1 + separate 6-use pool for live/clip)
_download_attempts: dict[str, deque[float]] = {}
_download_attempts_lock = Lock()
_last_attempts_cleanup = 0.0

_live_attempts: dict[str, deque[float]] = {}
_live_attempts_lock = Lock()
_last_live_cleanup = 0.0

# Bounded TTL preview cache
_preview_cache: OrderedDict[str, tuple[float, dict[str, Any]]] = OrderedDict()
_preview_cache_lock = Lock()

# Background job store
_jobs: dict[str, dict[str, Any]] = {}
_jobs_lock = Lock()
_job_executor = ThreadPoolExecutor(max_workers=int(os.getenv("JOB_MAX_WORKERS", "4")), thread_name_prefix="yyy-job")

# Lightweight anonymous usage stats
_stats_lock = Lock()
_stats_cache: dict[str, Any] | None = None


def _default_stats() -> dict[str, Any]:
    return {
        "total_downloads": 0,
        "public_downloads": 0,
        "owner_downloads": 0,
        "single_jobs": 0,
        "bulk_jobs": 0,
        "live_jobs": 0,
        "preview_requests": 0,
        "preview_cache_hits": 0,
        "failed_downloads": 0,
        "platforms": {},
        "resolutions": {},
        "formats": {},
        "updated_at": int(time()),
    }


def _load_stats_unlocked() -> dict[str, Any]:
    global _stats_cache
    if _stats_cache is not None:
        return _stats_cache
    if STATS_PATH.is_file():
        try:
            loaded = json.loads(STATS_PATH.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                base = _default_stats()
                base.update(loaded)
                for key in ("platforms", "resolutions", "formats"):
                    if not isinstance(base.get(key), dict):
                        base[key] = {}
                _stats_cache = base
                return _stats_cache
        except Exception:
            logger.warning("Could not read stats file; starting fresh")
    _stats_cache = _default_stats()
    return _stats_cache


def _save_stats_unlocked(data: dict[str, Any]) -> None:
    data["updated_at"] = int(time())
    try:
        STATS_PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = STATS_PATH.with_suffix(".tmp")
        tmp_path.write_text(json.dumps(data), encoding="utf-8")
        os.replace(tmp_path, STATS_PATH)
    except Exception:
        logger.debug("Could not persist stats file")


def record_stat(
    *,
    preview: bool = False,
    cache_hit: bool = False,
    download_platform: str | None = None,
    resolution: str | None = None,
    fmt: str | None = None,
    owner: bool = False,
    bulk: bool = False,
    live: bool = False,
    failed: bool = False,
) -> None:
    with _stats_lock:
        data = _load_stats_unlocked()
        if preview:
            data["preview_requests"] = int(data.get("preview_requests", 0)) + 1
            if cache_hit:
                data["preview_cache_hits"] = int(data.get("preview_cache_hits", 0)) + 1
        if failed:
            data["failed_downloads"] = int(data.get("failed_downloads", 0)) + 1
        if download_platform:
            data["total_downloads"] = int(data.get("total_downloads", 0)) + 1
            if owner:
                data["owner_downloads"] = int(data.get("owner_downloads", 0)) + 1
            else:
                data["public_downloads"] = int(data.get("public_downloads", 0)) + 1
            if live:
                data["live_jobs"] = int(data.get("live_jobs", 0)) + 1
            elif bulk:
                data["bulk_jobs"] = int(data.get("bulk_jobs", 0)) + 1
            else:
                data["single_jobs"] = int(data.get("single_jobs", 0)) + 1
            platforms = data.setdefault("platforms", {})
            platforms[download_platform] = int(platforms.get(download_platform, 0)) + 1
        if resolution:
            resolutions = data.setdefault("resolutions", {})
            resolutions[resolution] = int(resolutions.get(resolution, 0)) + 1
        if fmt:
            formats = data.setdefault("formats", {})
            formats[fmt] = int(formats.get(fmt, 0)) + 1
        _save_stats_unlocked(data)


def validate_public_http_url_str(raw_url: str) -> str:
    parsed = urlparse(raw_url.strip())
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
    return raw_url.strip()


def detect_platform(url: str) -> str:
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower().removeprefix("www.").removeprefix("m.")
    path = (parsed.path or "").lower()
    if host in {"youtube.com", "youtu.be", "music.youtube.com"} or host.endswith(".youtube.com"):
        if "/shorts/" in path:
            return "youtube_shorts"
        if host == "music.youtube.com":
            return "youtube_music"
        return "youtube"
    if host == "instagram.com" or host.endswith(".instagram.com"):
        if "/stories/" in path:
            return "instagram_stories"
        if "/reel/" in path or "/reels/" in path:
            return "instagram_reels"
        return "instagram"
    if host in {"x.com", "twitter.com", "fxtwitter.com", "vxtwitter.com"} or host.endswith(".twitter.com") or host.endswith(".x.com"):
        return "twitter"
    if "pinterest." in host or host == "pin.it":
        return "pinterest"
    if host == "tiktok.com" or host.endswith(".tiktok.com"):
        return "tiktok"
    if host in {"facebook.com", "fb.watch"} or host.endswith(".facebook.com"):
        return "facebook"
    if host == "reddit.com" or host.endswith(".reddit.com") or host == "redd.it":
        return "reddit"
    if host == "vimeo.com" or host.endswith(".vimeo.com"):
        return "vimeo"
    if host == "twitch.tv" or host.endswith(".twitch.tv"):
        return "twitch"
    return "other"


def extract_caption_and_hashtags(info: dict[str, Any]) -> tuple[str, list[str]]:
    description = (info.get("description") or "").strip()
    if not description:
        description = (info.get("title") or "").strip()
    tags_found = HASHTAG_RE.findall(description)
    info_tags = info.get("tags") or []
    hashtags: list[str] = []
    seen: set[str] = set()
    for raw in tags_found:
        norm = raw.lower()
        if norm not in seen:
            seen.add(norm)
            hashtags.append(raw)
    for raw in info_tags:
        if isinstance(raw, str) and raw.strip():
            tag = "#" + raw.strip().lstrip("#").replace(" ", "")
            norm = tag.lower()
            if norm not in seen and len(hashtags) < 30:
                seen.add(norm)
                hashtags.append(tag)
    if len(description) > 1200:
        description = description[:1197].rstrip() + "..."
    return description, hashtags[:25]


def pick_best_thumbnail(info: dict[str, Any]) -> str | None:
    thumbnails = info.get("thumbnails")
    if isinstance(thumbnails, list) and thumbnails:
        scored: list[tuple[int, str]] = []
        for entry in thumbnails:
            if not isinstance(entry, dict):
                continue
            thumb_url = entry.get("url")
            if not isinstance(thumb_url, str) or not thumb_url.startswith(("http://", "https://")):
                continue
            width = int(entry.get("width") or 0)
            height = int(entry.get("height") or 0)
            pref = int(entry.get("preference") or 0)
            score = width * height + pref * 1000
            scored.append((score, thumb_url))
        if scored:
            scored.sort(key=lambda item: item[0], reverse=True)
            return scored[0][1]
    thumb = info.get("thumbnail")
    if isinstance(thumb, str) and thumb.startswith(("http://", "https://")):
        return thumb
    return None


def safe_download_filename(title: str | None, ext: str, fallback: str = "yyyclips-download") -> str:
    cleaned = re.sub(r"[^\w\-. ]+", "", (title or "").strip(), flags=re.ASCII)
    cleaned = re.sub(r"\s+", "-", cleaned).strip(".-_")
    if not cleaned:
        cleaned = fallback
    if len(cleaned) > 72:
        cleaned = cleaned[:72].rstrip(".-_")
    return f"{cleaned}.{ext.lstrip('.')}"


class PreviewRequest(BaseModel):
    url: HttpUrl

    @field_validator("url")
    @classmethod
    def require_public_http_url(cls, value: HttpUrl) -> HttpUrl:
        validate_public_http_url_str(str(value))
        return value


class DownloadRequest(PreviewRequest):
    quality: str = Field(pattern=r"^(best|2160|1440|1080|720|480|360|audio)$")
    fps: str = Field(default="source", pattern=r"^(source|60|30|24)$")
    audio_bitrate: str = Field(default="192", pattern=r"^(320|256|192|128|96)$")
    audio_format: Literal["mp3", "m4a"] = Field(default="mp3")
    legacy_ios: bool = Field(default=False)
    turnstile_token: str | None = Field(default=None)


class BulkDownloadRequest(BaseModel):
    urls: list[str] = Field(min_length=1)
    quality: str = Field(pattern=r"^(best|2160|1440|1080|720|480|360|audio)$")
    fps: str = Field(default="source", pattern=r"^(source|60|30|24)$")
    audio_bitrate: str = Field(default="192", pattern=r"^(320|256|192|128|96)$")
    audio_format: Literal["mp3", "m4a"] = Field(default="mp3")
    turnstile_token: str | None = Field(default=None)


class BulkLinksRequest(BaseModel):
    urls: list[str] = Field(min_length=1)
    quality: str = Field(default="best", pattern=r"^(best|2160|1440|1080|720|480|360|audio)$")
    fps: str = Field(default="source", pattern=r"^(source|60|30|24)$")
    audio_format: Literal["mp3", "m4a"] = Field(default="mp3")
    turnstile_token: str | None = Field(default=None)


def parse_timestamp_seconds(raw: str | None) -> float:
    """Parse SS, MM:SS, or HH:MM:SS into non-negative seconds."""
    if raw is None:
        raise ValueError("Enter a valid timestamp (e.g. 0:30 or 01:15:00).")
    text = str(raw).strip()
    if not text:
        raise ValueError("Enter a valid timestamp (e.g. 0:30 or 01:15:00).")
    parts = text.split(":")
    if len(parts) > 3 or any(not re.fullmatch(r"\d+(\.\d+)?", p.strip()) for p in parts):
        raise ValueError(f"Invalid timestamp '{text}'. Use SS, MM:SS, or HH:MM:SS.")
    nums = [float(p.strip()) for p in parts]
    if len(nums) == 1:
        total = nums[0]
    elif len(nums) == 2:
        total = nums[0] * 60 + nums[1]
    else:
        total = nums[0] * 3600 + nums[1] * 60 + nums[2]
    if total < 0:
        raise ValueError("Timestamps cannot be negative.")
    return total


class CreateJobRequest(BaseModel):
    mode: Literal["single", "bulk", "live"] = Field(default="single")
    urls: list[str] = Field(min_length=1)
    quality: str = Field(default="best", pattern=r"^(best|2160|1440|1080|720|480|360|audio)$")
    fps: str = Field(default="source", pattern=r"^(source|60|30|24)$")
    audio_bitrate: str = Field(default="192", pattern=r"^(320|256|192|128|96)$")
    audio_format: Literal["mp3", "m4a"] = Field(default="mp3")
    legacy_ios: bool = Field(default=False)
    clip_mode: Literal["range", "from_now"] = Field(default="range")
    start_time: str | None = Field(default=None)
    end_time: str | None = Field(default=None)
    duration_seconds: int | None = Field(default=None, ge=5)
    turnstile_token: str | None = Field(default=None)


def get_client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def has_owner_access(token: str | None) -> bool:
    return bool(
        OWNER_BYPASS_TOKEN
        and token
        and hmac.compare_digest(token.encode("utf-8"), OWNER_BYPASS_TOKEN.encode("utf-8"))
    )


def get_remaining_quota(client_ip: str) -> int:
    now = monotonic()
    cutoff = now - DOWNLOAD_WINDOW_SECONDS
    with _download_attempts_lock:
        attempts = _download_attempts.get(client_ip)
        if not attempts:
            return DOWNLOADS_PER_IP
        valid = sum(1 for ts in attempts if ts > cutoff)
        return max(0, DOWNLOADS_PER_IP - valid)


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
                detail=f"Daily limit reached: {DOWNLOADS_PER_IP} downloads per IP every 24 hours. Please try again later.",
                headers={
                    "Retry-After": str(retry_after),
                    "X-RateLimit-Limit": str(DOWNLOADS_PER_IP),
                    "X-RateLimit-Remaining": "0",
                },
            )

        attempts.append(now)
        return now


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


def get_remaining_live_quota(client_ip: str) -> int:
    now = monotonic()
    cutoff = now - DOWNLOAD_WINDOW_SECONDS
    with _live_attempts_lock:
        attempts = _live_attempts.get(client_ip)
        if not attempts:
            return LIVE_USES_PER_IP
        valid = sum(1 for ts in attempts if ts > cutoff)
        return max(0, LIVE_USES_PER_IP - valid)


def reserve_live_slot(client_ip: str) -> float:
    global _last_live_cleanup
    now = monotonic()
    cutoff = now - DOWNLOAD_WINDOW_SECONDS
    with _live_attempts_lock:
        if now - _last_live_cleanup >= 300:
            for tracked_ip, attempts in list(_live_attempts.items()):
                while attempts and attempts[0] <= cutoff:
                    attempts.popleft()
                if not attempts:
                    del _live_attempts[tracked_ip]
            _last_live_cleanup = now
        attempts = _live_attempts.setdefault(client_ip, deque())
        while attempts and attempts[0] <= cutoff:
            attempts.popleft()
        if len(attempts) >= LIVE_USES_PER_IP:
            retry_after = max(1, int(attempts[0] + DOWNLOAD_WINDOW_SECONDS - now) + 1)
            raise HTTPException(
                status_code=429,
                detail=f"Live / Clip limit reached: {LIVE_USES_PER_IP} free uses per IP every 24 hours. Please try again later.",
                headers={
                    "Retry-After": str(retry_after),
                    "X-RateLimit-Limit": str(LIVE_USES_PER_IP),
                    "X-RateLimit-Remaining": "0",
                },
            )
        attempts.append(now)
        return now


def release_live_slot(client_ip: str, attempt: float) -> None:
    with _live_attempts_lock:
        attempts = _live_attempts.get(client_ip)
        if attempts is None:
            return
        try:
            attempts.remove(attempt)
        except ValueError:
            return
        if not attempts:
            del _live_attempts[client_ip]


async def verify_turnstile_if_enabled(
    request: Request,
    token: str | None,
    owner_bypass: bool,
) -> None:
    """Verify Cloudflare Turnstile token when enabled via env vars.
    Owner key ALWAYS bypasses Turnstile completely.
    """
    if owner_bypass or not TURNSTILE_ENABLED:
        return

    resolved_token = (request.headers.get("x-turnstile-token") or token or "").strip()
    if not resolved_token:
        raise HTTPException(
            status_code=403,
            detail="Verification required. Please complete the security check and try again.",
        )

    client_ip = get_client_ip(request)
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(
                "https://challenges.cloudflare.com/turnstile/v0/siteverify",
                data={
                    "secret": TURNSTILE_SECRET_KEY,
                    "response": resolved_token,
                    "remoteip": client_ip,
                },
            )
            result = resp.json()
    except Exception as error:
        logger.warning("Turnstile verification request failed: %s", error)
        raise HTTPException(
            status_code=503,
            detail="Security check service is temporarily unavailable. Please try again.",
        ) from error

    if not result.get("success"):
        raise HTTPException(
            status_code=403,
            detail="Security check failed or expired. Please refresh and try again.",
        )


def build_format_selector(
    quality: str,
    fps: str,
    audio_format: str = "mp3",
    legacy_ios: bool = False,
) -> str:
    if quality == "audio":
        if audio_format == "m4a":
            return "bestaudio[ext=m4a]/bestaudio[acodec^=mp4a]/bestaudio/best"
        return "bestaudio/best"

    if legacy_ios:
        # iPhone 6 / iOS 12 Safari cannot hardware-decode VP9 or AV1; prefer H.264 + AAC <=720p.
        return (
            "bestvideo[vcodec^=avc1][height<=720][fps<=30]+bestaudio[acodec^=mp4a]/"
            "bestvideo[vcodec^=avc1][height<=720]+bestaudio[acodec^=mp4a]/"
            "best[vcodec^=avc1][ext=mp4][height<=720]/"
            "bestvideo[vcodec^=avc1][ext=mp4]+bestaudio[ext=m4a]/"
            "best[vcodec^=avc1][ext=mp4]/"
            "best[ext=mp4][height<=720]/"
            "best[ext=mp4]/best"
        )

    height_filter = f"[height<={QUALITY_HEIGHTS[quality]}]" if quality in QUALITY_HEIGHTS else ""
    fps_filter = f"[fps<={fps}]" if fps != "source" else ""
    # Prefer native MP4 (H.264/MP4) + M4A (AAC) so FFmpeg stream-copies without slow audio re-encoding.
    return (
        f"bestvideo[ext=mp4]{height_filter}{fps_filter}+bestaudio[ext=m4a]/"
        f"bestvideo[ext=mp4]{height_filter}{fps_filter}+bestaudio/"
        f"best[ext=mp4]{height_filter}{fps_filter}/"
        f"bestvideo{height_filter}{fps_filter}+bestaudio/"
        f"best{height_filter}{fps_filter}"
    )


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


def _apply_impersonation(options: dict[str, Any]) -> None:
    try:
        import curl_cffi  # noqa: F401
    except ImportError:
        return
    try:
        from yt_dlp.networking.impersonate import ImpersonateTarget
        options["impersonate"] = ImpersonateTarget.from_str("chrome")
    except Exception:
        options["impersonate"] = "chrome"


def _base_ytdlp_options(cookie_file: str | None) -> dict[str, Any]:
    options: dict[str, Any] = {
        "noplaylist": True,
        "extract_flat": False,
        "logger": yt_dlp_logger,
        "quiet": True,
        "no_warnings": True,
        "js_runtimes": {"deno": {}},
        "socket_timeout": 20,
        "retries": 3,
        "extractor_retries": 3,
        "fragment_retries": 5,
        "skip_unavailable_fragments": True,
        "concurrent_fragment_downloads": CONCURRENT_FRAGMENTS,
        "http_chunk_size": HTTP_CHUNK_SIZE,
        "buffersize": 1024 * 1024,
        "http_headers": {
            "Accept-Language": "en-US,en;q=0.9",
        },
    }
    _apply_impersonation(options)
    if cookie_file:
        options["cookiefile"] = cookie_file
    return options


def _probe_streams(file_path: Path) -> tuple[str | None, str | None]:
    """Return (video_codec, audio_codec) using ffprobe, or (None, None) on failure."""
    try:
        result = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_entries",
                "stream=codec_type,codec_name",
                "-of",
                "json",
                str(file_path),
            ],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        if result.returncode != 0:
            return None, None
        payload = json.loads(result.stdout or "{}")
        v_codec: str | None = None
        a_codec: str | None = None
        for stream in payload.get("streams", []):
            stype = stream.get("codec_type")
            sname = (stream.get("codec_name") or "").lower()
            if stype == "video" and v_codec is None:
                v_codec = sname
            elif stype == "audio" and a_codec is None:
                a_codec = sname
        return v_codec, a_codec
    except Exception:
        return None, None


def _friendly_download_error(error: Exception, source_url: str) -> str:
    message = str(error)
    lower_msg = message.lower()
    lower_url = source_url.lower()
    if "unsupported url" in lower_msg or "not a valid url" in lower_msg:
        return "This site or link is not supported yet. Try a direct post or video URL."
    if "patreon.com" in lower_url and ("sign in" in lower_msg or "login required" in lower_msg or "private" in lower_msg):
        return "This Patreon post requires login or membership. Only public posts work without cookies."
    if "twitter.com" in lower_url or "x.com" in lower_url:
        if "login" in lower_msg or "sign in" in lower_msg or "unauthorized" in lower_msg:
            return "This X post requires authorization. Try a public post link."
        return "This X post is unavailable, private, or removed."
    if ("instagram.com" in lower_url or "tiktok.com" in lower_url) and (
        "login" in lower_msg or "sign in" in lower_msg or "private" in lower_msg
    ):
        return "This post is private or requires login. Try a public link."
    if "max-filesize" in lower_msg or "file is larger" in lower_msg:
        return "This video exceeds the 1 GB download limit. Try a lower resolution."
    if "timed out" in lower_msg or "timeout" in lower_msg:
        return "The source took too long to respond. Please try again."
    if "video unavailable" in lower_msg or "this video is unavailable" in lower_msg:
        return "This video is unavailable, private, removed, or region-restricted."
    if "sign in" in lower_msg or "login required" in lower_msg:
        return "This source requires login. Only public links are supported without cookies."
    if "failed to extract any player response" in lower_msg:
        return "The source could not be processed right now. Please try again in a moment."
    return "Could not complete this download. Check the link and try again."


def process_download(
    request: DownloadRequest,
    workdir: Path,
    cookie_file: str | None,
    progress_cb: Any | None = None,
) -> tuple[Path, str, str]:
    """Download and smartly remux/convert only when needed.
    Returns (output_path, media_type, download_filename).
    """
    source_template = str(workdir / "source.%(ext)s")
    is_audio = request.quality == "audio"
    audio_fmt = request.audio_format if is_audio else "mp3"

    def _hook(d: dict[str, Any]) -> None:
        if progress_cb is None:
            return
        status = d.get("status")
        if status == "downloading":
            total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
            downloaded = d.get("downloaded_bytes") or 0
            pct = (downloaded / total * 85.0) if total else None
            progress_cb(
                stage="downloading",
                progress=pct,
                speed_bps=d.get("speed"),
                eta_seconds=d.get("eta"),
            )
        elif status == "finished":
            progress_cb(stage="muxing", progress=88.0, speed_bps=None, eta_seconds=0)

    options = _base_ytdlp_options(cookie_file)
    options.update(
        {
            "format": build_format_selector(request.quality, request.fps, audio_fmt, legacy_ios=request.legacy_ios),
            "outtmpl": source_template,
            "merge_output_format": "mp4" if not is_audio else None,
            "max_filesize": MAX_DOWNLOAD_BYTES,
            "restrictfilenames": True,
            "progress_hooks": [_hook],
        }
    )
    if options["merge_output_format"] is None:
        del options["merge_output_format"]

    if progress_cb:
        progress_cb(stage="extracting", progress=6.0, speed_bps=None, eta_seconds=None)

    with yt_dlp.YoutubeDL(options) as downloader:
        info = downloader.extract_info(str(request.url), download=True)

    candidates = [
        path
        for path in workdir.glob("source.*")
        if path.is_file() and not path.name.endswith((".part", ".ytdl"))
    ]
    if not candidates:
        raise RuntimeError("The source video was not produced by the downloader.")
    source = max(candidates, key=lambda path: path.stat().st_size)
    title = info.get("title") if isinstance(info, dict) else None

    if progress_cb:
        progress_cb(stage="muxing", progress=90.0, speed_bps=None, eta_seconds=None)

    if is_audio:
        target_ext = audio_fmt
        media_type = "audio/mp4" if audio_fmt == "m4a" else "audio/mpeg"
        output = workdir / f"yyy-download.{target_ext}"
        _, a_codec = _probe_streams(source)
        if audio_fmt == "m4a" and source.suffix.lower() in {".m4a", ".mp4"} and a_codec in {"aac", None}:
            source.replace(output)
        elif audio_fmt == "m4a" and a_codec == "aac":
            cmd = [
                "ffmpeg", "-y", "-nostdin", "-hide_banner", "-loglevel", "error",
                "-i", str(source), "-map", "0:a:0", "-vn", "-c:a", "copy", str(output),
            ]
            result = subprocess.run(cmd, capture_output=True, text=True, timeout=300, check=False)
            if result.returncode:
                logger.error("FFmpeg audio copy failed: %s", result.stderr[-2000:])
                raise RuntimeError("Audio stream could not be packaged as M4A.")
        else:
            cmd = [
                "ffmpeg", "-y", "-nostdin", "-hide_banner", "-loglevel", "error",
                "-i", str(source), "-map", "0:a:0", "-vn", "-threads", "0",
            ]
            if audio_fmt == "m4a":
                cmd.extend(["-codec:a", "aac", "-b:a", f"{request.audio_bitrate}k", "-f", "mp4"])
            else:
                cmd.extend(["-codec:a", "libmp3lame", "-b:a", f"{request.audio_bitrate}k", "-f", "mp3"])
            cmd.append(str(output))
            result = subprocess.run(cmd, capture_output=True, text=True, timeout=600, check=False)
            if result.returncode:
                logger.error("FFmpeg audio conversion failed: %s", result.stderr[-2000:])
                raise RuntimeError("The downloaded audio could not be converted to the requested format.")
        return output, media_type, safe_download_filename(title, target_ext, fallback="yyyclips-audio")

    # Video output: avoid slow re-encoding whenever the stream is already MP4-compatible.
    output = workdir / "yyy-download.mp4"
    v_codec, a_codec = _probe_streams(source)
    legacy_ios = bool(request.legacy_ios)
    mp4_video_ok = (v_codec in {"h264", None}) if legacy_ios else (v_codec in {"h264", "hevc", "av1", "vp9", None})
    mp4_audio_ok = (a_codec in {"aac", None}) if legacy_ios else (a_codec in {"aac", "mp3", "alac", None})
    source_is_mp4 = source.suffix.lower() == ".mp4"
    file_size = source.stat().st_size

    if not legacy_ios and source_is_mp4 and mp4_video_ok and mp4_audio_ok:
        # Already valid MP4 — zero re-encoding, near-instant!
        source.replace(output)
        return output, "video/mp4", safe_download_filename(title, "mp4")

    command = [
        "ffmpeg", "-y", "-nostdin", "-hide_banner", "-loglevel", "error",
        "-i", str(source), "-map", "0:v:0", "-map", "0:a:0?", "-threads", "0",
    ]
    if mp4_video_ok:
        command.extend(["-c:v", "copy"])
    else:
        # Fallback for older iOS devices (iPhone 6 / iOS 12) when source only offered VP9/AV1.
        command.extend([
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "24",
            "-pix_fmt", "yuv420p", "-vf", "scale=-2:'min(720,ih)'",
        ])
    if mp4_audio_ok:
        command.extend(["-c:a", "copy"])
    else:
        command.extend(["-c:a", "aac", "-b:a", f"{request.audio_bitrate}k"])

    if legacy_ios or file_size <= FASTSTART_MAX_BYTES:
        command.extend(["-movflags", "+faststart"])

    command.extend(["-f", "mp4", str(output)])
    result = subprocess.run(command, capture_output=True, text=True, timeout=600, check=False)
    if result.returncode:
        logger.error("FFmpeg processing failed: %s", result.stderr[-2000:])
        raise RuntimeError("The downloaded streams could not be converted to MP4.")

    return output, "video/mp4", safe_download_filename(title, "mp4")


def extract_video_preview(url: str, cookie_file: str | None) -> tuple[dict[str, Any], bool]:
    now = time()
    with _preview_cache_lock:
        cached = _preview_cache.get(url)
        if cached and now - cached[0] < PREVIEW_CACHE_TTL:
            _preview_cache.move_to_end(url)
            return cached[1], True

    options = _base_ytdlp_options(cookie_file)
    options["skip_download"] = True

    with yt_dlp.YoutubeDL(options) as downloader:
        info = downloader.extract_info(url, download=False)
    if not info:
        raise RuntimeError("No video information was returned by the source.")

    caption, hashtags = extract_caption_and_hashtags(info)
    thumbnail = pick_best_thumbnail(info)
    available_heights = sorted(
        {
            int(f["height"])
            for f in (info.get("formats") or [])
            if isinstance(f, dict) and f.get("height") and f.get("vcodec") not in (None, "none")
        },
        reverse=True,
    )
    payload: dict[str, Any] = {
        "title": info.get("title") or "Untitled video",
        "thumbnail": thumbnail,
        "duration": info.get("duration"),
        "uploader": info.get("uploader") or info.get("channel") or info.get("creator"),
        "platform": detect_platform(url),
        "caption": caption,
        "hashtags": hashtags,
        "available_heights": [h for h in available_heights if h >= 240][:8],
        "webpage_url": info.get("webpage_url") or url,
        "is_live": bool(info.get("is_live")),
        "was_live": bool(info.get("was_live")),
        "live_status": info.get("live_status"),
    }

    with _preview_cache_lock:
        _preview_cache[url] = (now, payload)
        _preview_cache.move_to_end(url)
        while len(_preview_cache) > PREVIEW_CACHE_MAX:
            _preview_cache.popitem(last=False)

    return payload, False


def extract_direct_link(url: str, quality: str, fps: str, audio_format: str, cookie_file: str | None) -> dict[str, Any]:
    options = _base_ytdlp_options(cookie_file)
    options["skip_download"] = True
    # Prefer progressive (single-file) URL when possible so direct copy-link plays/downloads directly.
    if quality == "audio":
        options["format"] = build_format_selector("audio", fps, audio_format)
    else:
        height_filter = f"[height<={QUALITY_HEIGHTS[quality]}]" if quality in QUALITY_HEIGHTS else ""
        fps_filter = f"[fps<={fps}]" if fps != "source" else ""
        options["format"] = (
            f"best[ext=mp4]{height_filter}{fps_filter}[acodec!=none][vcodec!=none]/"
            f"best{height_filter}{fps_filter}[acodec!=none][vcodec!=none]/"
            f"best[ext=mp4]{height_filter}{fps_filter}/"
            f"best"
        )

    with yt_dlp.YoutubeDL(options) as downloader:
        info = downloader.extract_info(url, download=False)
    if not info:
        raise RuntimeError("No stream information returned.")
    direct_url = info.get("url")
    if not direct_url and isinstance(info.get("requested_formats"), list) and info["requested_formats"]:
        direct_url = info["requested_formats"][0].get("url")
    if not direct_url:
        raise RuntimeError("Direct stream URL unavailable for this video.")
    return {
        "source_url": url,
        "title": info.get("title") or "Untitled video",
        "platform": detect_platform(url),
        "direct_url": direct_url,
        "ext": info.get("ext") or ("m4a" if quality == "audio" and audio_format == "m4a" else "mp4"),
        "thumbnail": pick_best_thumbnail(info),
    }


def _cleanup_expired_jobs() -> None:
    now = time()
    expired: list[tuple[str, str | None]] = []
    with _jobs_lock:
        for jid, job in list(_jobs.items()):
            created = float(job.get("updated_at") or job.get("created_at") or now)
            if now - created > JOB_TTL_SECONDS:
                expired.append((jid, job.get("workdir")))
                del _jobs[jid]
    for _, workdir in expired:
        if workdir:
            shutil.rmtree(workdir, ignore_errors=True)


def _update_job(job_id: str, **updates: Any) -> None:
    with _jobs_lock:
        job = _jobs.get(job_id)
        if not job:
            return
        job.update(updates)
        job["updated_at"] = time()


def _update_job_item(job_id: str, index: int, **updates: Any) -> None:
    with _jobs_lock:
        job = _jobs.get(job_id)
        if not job:
            return
        items = job.get("items") or []
        if 0 <= index < len(items):
            items[index].update(updates)
        # Recompute overall bulk progress from items
        if items:
            total_pct = sum(float(it.get("progress") or 0.0) for it in items) / len(items)
            job["progress"] = round(min(97.0, total_pct), 1)
        job["updated_at"] = time()


def process_live_download(
    url: str,
    quality: str,
    fps: str,
    audio_bitrate: str,
    audio_format: Literal["mp3", "m4a"],
    clip_mode: Literal["range", "from_now"],
    start_sec: float | None,
    end_sec: float | None,
    duration_sec: int | None,
    workdir: Path,
    cookie_file: str | None,
    progress_cb: Any | None = None,
) -> tuple[Path, str, str]:
    """Download a specific time range (VOD/DVR/clip) or record live stream for duration_sec."""
    is_audio = quality == "audio"
    audio_fmt = audio_format if is_audio else "mp3"
    fmt_selector = build_format_selector(quality, fps, audio_fmt)

    if progress_cb:
        progress_cb(stage="extracting", progress=5.0, speed_bps=None, eta_seconds=None)

    if clip_mode == "range":
        assert start_sec is not None and end_sec is not None and end_sec > start_sec
        source_template = str(workdir / "source.%(ext)s")

        def _hook(d: dict[str, Any]) -> None:
            if progress_cb is None:
                return
            status = d.get("status")
            if status == "downloading":
                total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
                downloaded = d.get("downloaded_bytes") or 0
                pct = (downloaded / total * 86.0) if total else None
                progress_cb(stage="downloading", progress=pct, speed_bps=d.get("speed"), eta_seconds=d.get("eta"))
            elif status == "finished":
                progress_cb(stage="muxing", progress=90.0, speed_bps=None, eta_seconds=0)

        from yt_dlp.utils import download_range_func

        options = _base_ytdlp_options(cookie_file)
        options.update(
            {
                "format": fmt_selector,
                "outtmpl": source_template,
                "merge_output_format": "mp4" if not is_audio else None,
                "max_filesize": MAX_DOWNLOAD_BYTES,
                "restrictfilenames": True,
                "download_ranges": download_range_func(None, [(start_sec, end_sec)]),
                "force_keyframes_at_cuts": False,
                "progress_hooks": [_hook],
            }
        )
        if options["merge_output_format"] is None:
            del options["merge_output_format"]

        with yt_dlp.YoutubeDL(options) as downloader:
            info = downloader.extract_info(url, download=True)

        candidates = [
            path for path in workdir.glob("source.*")
            if path.is_file() and not path.name.endswith((".part", ".ytdl"))
        ]
        if not candidates:
            raise RuntimeError("No media segment was produced for that time range.")
        source = max(candidates, key=lambda p: p.stat().st_size)
        raw_title = (info.get("title") if isinstance(info, dict) else None) or "yyyclips-clip"
        title = f"{raw_title}-clip"

        if is_audio:
            target_ext = audio_fmt
            media_type = "audio/mp4" if audio_fmt == "m4a" else "audio/mpeg"
            output = workdir / f"yyy-clip.{target_ext}"
            _, a_codec = _probe_streams(source)
            if audio_fmt == "m4a" and source.suffix.lower() in {".m4a", ".mp4"} and a_codec in {"aac", None}:
                source.replace(output)
            else:
                cmd = ["ffmpeg", "-y", "-nostdin", "-hide_banner", "-loglevel", "error", "-i", str(source), "-map", "0:a:0", "-vn", "-threads", "0"]
                if audio_fmt == "m4a":
                    cmd.extend(["-codec:a", "aac", "-b:a", f"{audio_bitrate}k", "-f", "mp4"])
                else:
                    cmd.extend(["-codec:a", "libmp3lame", "-b:a", f"{audio_bitrate}k", "-f", "mp3"])
                cmd.append(str(output))
                res = subprocess.run(cmd, capture_output=True, text=True, timeout=600, check=False)
                if res.returncode:
                    raise RuntimeError("Clip audio could not be converted to the requested format.")
            return output, media_type, safe_download_filename(title, target_ext, fallback="yyyclips-clip")

        output = workdir / "yyy-clip.mp4"
        v_codec, a_codec = _probe_streams(source)
        mp4_video_ok = v_codec in {"h264", "hevc", "av1", "vp9", None}
        mp4_audio_ok = a_codec in {"aac", "mp3", "alac", None}
        if source.suffix.lower() == ".mp4" and mp4_video_ok and mp4_audio_ok:
            source.replace(output)
            return output, "video/mp4", safe_download_filename(title, "mp4", fallback="yyyclips-clip")

        cmd = ["ffmpeg", "-y", "-nostdin", "-hide_banner", "-loglevel", "error", "-i", str(source), "-map", "0:v:0", "-map", "0:a:0?", "-threads", "0", "-c:v", "copy"]
        cmd.extend(["-c:a", "copy"] if mp4_audio_ok else ["-c:a", "aac", "-b:a", f"{audio_bitrate}k"])
        if source.stat().st_size <= FASTSTART_MAX_BYTES:
            cmd.extend(["-movflags", "+faststart"])
        cmd.extend(["-f", "mp4", str(output)])
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=600, check=False)
        if res.returncode:
            raise RuntimeError("Clipped streams could not be packaged as MP4.")
        return output, "video/mp4", safe_download_filename(title, "mp4", fallback="yyyclips-clip")

    # clip_mode == "from_now": record live edge for exact duration_sec using ffmpeg
    if duration_sec is None or duration_sec < 5:
        raise RuntimeError("Select a recording duration of at least 5 seconds.")

    options = _base_ytdlp_options(cookie_file)
    options["skip_download"] = True
    options["format"] = (
        fmt_selector if is_audio
        else (
            f"best[ext=mp4]{f'[height<={QUALITY_HEIGHTS[quality]}]' if quality in QUALITY_HEIGHTS else ''}/"
            f"best{f'[height<={QUALITY_HEIGHTS[quality]}]' if quality in QUALITY_HEIGHTS else ''}/"
            f"{fmt_selector}"
        )
    )
    with yt_dlp.YoutubeDL(options) as downloader:
        info = downloader.extract_info(url, download=False)
    if not isinstance(info, dict):
        raise RuntimeError("Could not read live stream information.")

    title = f"{info.get('title') or 'yyyclips-live'}-live"
    headers_dict = info.get("http_headers") or {}
    req_formats = info.get("requested_formats") or []
    header_str = "".join(f"{k}: {v}\r\n" for k, v in headers_dict.items() if isinstance(k, str) and isinstance(v, str))

    def _build_inputs() -> list[str]:
        args: list[str] = []
        if req_formats and len(req_formats) >= 2 and not is_audio:
            for rf in req_formats[:2]:
                u = rf.get("url")
                if u:
                    if header_str:
                        args.extend(["-headers", header_str])
                    args.extend(["-i", u])
        else:
            stream_url = info.get("url") or (req_formats[0].get("url") if req_formats else None)
            if not stream_url:
                raise RuntimeError("No playable live stream URL found.")
            if header_str:
                args.extend(["-headers", header_str])
            args.extend(["-i", stream_url])
        return args

    input_args = _build_inputs()
    target_ext = audio_fmt if is_audio else "mp4"
    media_type = ("audio/mp4" if audio_fmt == "m4a" else "audio/mpeg") if is_audio else "video/mp4"
    output = workdir / f"yyy-live.{target_ext}"

    cmd = ["ffmpeg", "-y", "-nostdin", "-hide_banner", "-loglevel", "error", *input_args, "-t", str(duration_sec)]
    if is_audio:
        cmd.extend(["-vn"])
        if audio_fmt == "m4a":
            cmd.extend(["-c:a", "aac", "-b:a", f"{audio_bitrate}k", "-f", "mp4"])
        else:
            cmd.extend(["-c:a", "libmp3lame", "-b:a", f"{audio_bitrate}k", "-f", "mp3"])
    else:
        cmd.extend(["-c", "copy", "-bsf:a", "aac_adtstoasc", "-f", "mp4"])
    cmd.append(str(output))

    started = monotonic()
    proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
    hard_timeout = duration_sec + 90
    while proc.poll() is None:
        elapsed = monotonic() - started
        if elapsed > hard_timeout:
            proc.kill()
            raise RuntimeError("Live recording timed out before finishing.")
        if progress_cb:
            pct = min(94.0, 8.0 + (elapsed / duration_sec) * 84.0)
            eta = max(0, int(duration_sec - elapsed))
            progress_cb(stage="recording", progress=pct, speed_bps=None, eta_seconds=eta)
        import time as _t
        _t.sleep(0.8)

    stderr_text = (proc.stderr.read() if proc.stderr else "") or ""
    if proc.returncode != 0 or not output.is_file() or output.stat().st_size == 0:
        if not is_audio:
            # Fallback without aac_adtstoasc (or transcode audio) for non-AAC live streams
            fb_cmd = [
                "ffmpeg", "-y", "-nostdin", "-hide_banner", "-loglevel", "error",
                *input_args, "-t", str(duration_sec),
                "-c:v", "copy", "-c:a", "aac", "-b:a", f"{audio_bitrate}k", "-f", "mp4", str(output),
            ]
            res = subprocess.run(fb_cmd, capture_output=True, text=True, timeout=hard_timeout, check=False)
            if res.returncode != 0 or not output.is_file() or output.stat().st_size == 0:
                logger.error("Live recording failed: %s / %s", stderr_text[-1000:], res.stderr[-1000:])
                raise RuntimeError("Could not record this live stream. Live recording works best with public YouTube and Twitch streams—or try Time Range mode.")
        else:
            logger.error("Live audio recording failed: %s", stderr_text[-1000:])
            raise RuntimeError("Could not record audio from this live stream.")

    return output, media_type, safe_download_filename(title, target_ext, fallback="yyyclips-live")


def _run_live_job(
    job_id: str,
    url: str,
    quality: str,
    fps: str,
    audio_bitrate: str,
    audio_format: Literal["mp3", "m4a"],
    clip_mode: Literal["range", "from_now"],
    start_sec: float | None,
    end_sec: float | None,
    duration_sec: int | None,
    client_ip: str,
    attempt: float | None,
    owner_bypass: bool,
) -> None:
    workdir = Path(tempfile.mkdtemp(prefix=f"yyy-live-{job_id[:12]}-", dir="/tmp"))
    cookie_file: str | None = None
    _update_job(job_id, workdir=str(workdir), status="extracting", progress=4.0)
    try:
        cookie_file = prepare_cookie_file()

        def _cb(stage: str, progress: float | None, speed_bps: float | None, eta_seconds: float | None) -> None:
            upd: dict[str, Any] = {"status": stage}
            if progress is not None:
                upd["progress"] = round(min(98.0, max(1.0, progress)), 1)
            upd["speed_bps"] = speed_bps
            upd["eta_seconds"] = eta_seconds
            _update_job(job_id, **upd)

        output, media_type, filename = process_live_download(
            url, quality, fps, audio_bitrate, audio_format,
            clip_mode, start_sec, end_sec, duration_sec,
            workdir, cookie_file, progress_cb=_cb,
        )
        record_stat(
            download_platform=detect_platform(url),
            resolution="audio" if quality == "audio" else quality,
            fmt=audio_format if quality == "audio" else "mp4",
            owner=owner_bypass,
            live=True,
        )
        _update_job(
            job_id,
            status="ready",
            progress=100.0,
            speed_bps=None,
            eta_seconds=0,
            file_path=str(output),
            media_type=media_type,
            filename=filename,
            size_bytes=output.stat().st_size,
        )
    except Exception as error:
        shutil.rmtree(workdir, ignore_errors=True)
        if attempt is not None:
            release_live_slot(client_ip, attempt)
        record_stat(failed=True)
        logger.exception("Live job %s failed", job_id)
        msg = str(error) if isinstance(error, RuntimeError) else _friendly_download_error(error, url)
        _update_job(job_id, status="error", progress=0.0, speed_bps=None, eta_seconds=None, error=msg, workdir=None)
    finally:
        if cookie_file:
            Path(cookie_file).unlink(missing_ok=True)


def _run_single_job(job_id: str, payload: DownloadRequest, client_ip: str, attempt: float | None, owner_bypass: bool) -> None:
    workdir = Path(tempfile.mkdtemp(prefix=f"yyy-job-{job_id[:12]}-", dir="/tmp"))
    cookie_file: str | None = None
    _update_job(job_id, workdir=str(workdir), status="extracting", progress=4.0)
    try:
        cookie_file = prepare_cookie_file()

        def _cb(stage: str, progress: float | None, speed_bps: float | None, eta_seconds: float | None) -> None:
            upd: dict[str, Any] = {"status": stage}
            if progress is not None:
                upd["progress"] = round(min(98.0, max(1.0, progress)), 1)
            upd["speed_bps"] = speed_bps
            upd["eta_seconds"] = eta_seconds
            _update_job(job_id, **upd)

        output, media_type, filename = process_download(payload, workdir, cookie_file, progress_cb=_cb)
        platform = detect_platform(str(payload.url))
        fmt_label = payload.audio_format if payload.quality == "audio" else "mp4"
        record_stat(
            download_platform=platform,
            resolution="audio" if payload.quality == "audio" else payload.quality,
            fmt=fmt_label,
            owner=owner_bypass,
            bulk=False,
        )
        _update_job(
            job_id,
            status="ready",
            progress=100.0,
            speed_bps=None,
            eta_seconds=0,
            file_path=str(output),
            media_type=media_type,
            filename=filename,
            size_bytes=output.stat().st_size,
        )
    except Exception as error:
        shutil.rmtree(workdir, ignore_errors=True)
        if attempt is not None:
            release_download_slot(client_ip, attempt)
        record_stat(failed=True)
        logger.exception("Single job %s failed", job_id)
        _update_job(
            job_id,
            status="error",
            progress=0.0,
            speed_bps=None,
            eta_seconds=None,
            error=_friendly_download_error(error, str(payload.url)),
            workdir=None,
        )
    finally:
        if cookie_file:
            Path(cookie_file).unlink(missing_ok=True)


def _run_bulk_job(
    job_id: str,
    urls: list[str],
    quality: str,
    fps: str,
    audio_bitrate: str,
    audio_format: Literal["mp3", "m4a"],
    client_ip: str,
    attempts: list[float],
    owner_bypass: bool,
) -> None:
    workdir = Path(tempfile.mkdtemp(prefix=f"yyy-bulk-{job_id[:12]}-", dir="/tmp"))
    cookie_file: str | None = None
    _update_job(job_id, workdir=str(workdir), status="downloading", progress=2.0)
    results: list[tuple[int, Path, str]] = []
    failed_indices: list[int] = []
    try:
        cookie_file = prepare_cookie_file()

        def _worker(idx: int, raw_url: str) -> tuple[int, Path | None, str | None, str | None]:
            item_dir = workdir / f"item-{idx + 1:02d}"
            item_dir.mkdir(parents=True, exist_ok=True)
            _update_job_item(job_id, idx, status="extracting", progress=5.0)
            try:
                req = DownloadRequest(
                    url=raw_url,
                    quality=quality,
                    fps=fps,
                    audio_bitrate=audio_bitrate,
                    audio_format=audio_format,
                )

                def _cb(stage: str, progress: float | None, speed_bps: float | None, eta_seconds: float | None) -> None:
                    upd: dict[str, Any] = {"status": stage}
                    if progress is not None:
                        upd["progress"] = round(min(96.0, max(1.0, progress)), 1)
                    if speed_bps is not None:
                        upd["speed_bps"] = speed_bps
                    _update_job_item(job_id, idx, **upd)

                out_path, _, nice_name = process_download(req, item_dir, cookie_file, progress_cb=_cb)
                _update_job_item(job_id, idx, status="done", progress=100.0, filename=nice_name)
                platform = detect_platform(raw_url)
                record_stat(
                    download_platform=platform,
                    resolution="audio" if quality == "audio" else quality,
                    fmt=audio_format if quality == "audio" else "mp4",
                    owner=owner_bypass,
                    bulk=True,
                )
                return idx, out_path, nice_name, None
            except Exception as err:
                shutil.rmtree(item_dir, ignore_errors=True)
                record_stat(failed=True)
                msg = _friendly_download_error(err, raw_url)
                _update_job_item(job_id, idx, status="error", progress=100.0, error=msg)
                return idx, None, None, msg

        workers = min(BULK_MAX_WORKERS, max(1, len(urls)))
        with ThreadPoolExecutor(max_workers=workers) as pool:
            futures = [pool.submit(_worker, i, u) for i, u in enumerate(urls)]
            for future in as_completed(futures):
                idx, out_path, nice_name, _ = future.result()
                if out_path is not None and nice_name is not None:
                    results.append((idx, out_path, nice_name))
                else:
                    failed_indices.append(idx)

        if not results:
            raise RuntimeError("None of the submitted links could be downloaded.")

        # Release quota slots only for failed items so users are not penalized.
        if not owner_bypass and attempts:
            for failed_idx in failed_indices:
                if failed_idx < len(attempts):
                    release_download_slot(client_ip, attempts[failed_idx])

        _update_job(job_id, status="zipping", progress=97.0)
        archive = workdir / "yyyclips-bulk-download.zip"
        results.sort(key=lambda item: item[0])
        with ZipFile(archive, "w", compression=ZIP_STORED) as bundle:
            for idx, out_path, nice_name in results:
                bundle.write(out_path, arcname=f"{idx + 1:02d}-{nice_name}")
                shutil.rmtree(out_path.parent, ignore_errors=True)

        warning = None
        if failed_indices:
            warning = f"{len(results)} of {len(urls)} videos packaged. {len(failed_indices)} failed."

        _update_job(
            job_id,
            status="ready",
            progress=100.0,
            file_path=str(archive),
            media_type="application/zip",
            filename="yyyclips-bulk-download.zip",
            size_bytes=archive.stat().st_size,
            warning=warning,
            succeeded_count=len(results),
            failed_count=len(failed_indices),
        )
    except Exception as error:
        shutil.rmtree(workdir, ignore_errors=True)
        for attempt in attempts:
            release_download_slot(client_ip, attempt)
        logger.exception("Bulk job %s failed", job_id)
        _update_job(
            job_id,
            status="error",
            progress=0.0,
            error="No videos in this batch could be downloaded. Check each link and try again.",
            workdir=None,
        )
    finally:
        if cookie_file:
            Path(cookie_file).unlink(missing_ok=True)


def _schedule_delayed_cleanup(job_id: str, workdir: Path, delay_seconds: int = 90) -> None:
    def _clean() -> None:
        import time as _t
        _t.sleep(delay_seconds)
        shutil.rmtree(workdir, ignore_errors=True)
        with _jobs_lock:
            _jobs.pop(job_id, None)

    Thread(target=_clean, daemon=True).start()


# ----------------------------- Public Endpoints -----------------------------

@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok", "version": "2.0.0"}


@app.get("/api/config")
async def public_config(response: Response) -> dict[str, Any]:
    response.headers["Cache-Control"] = "public, max-age=300, stale-while-revalidate=600"
    return {
        "turnstile_enabled": TURNSTILE_ENABLED,
        "turnstile_site_key": TURNSTILE_SITE_KEY if TURNSTILE_ENABLED else None,
        "daily_limit": DOWNLOADS_PER_IP,
        "live_daily_limit": LIVE_USES_PER_IP,
        "live_max_seconds_standard": LIVE_MAX_SECONDS_STANDARD,
        "live_max_seconds_owner": LIVE_MAX_SECONDS_OWNER,
        "max_standard_bulk": MAX_STANDARD_BULK,
        "audio_formats": ["mp3", "m4a"],
        "qualities": ["best", "2160", "1440", "1080", "720", "480", "360", "audio"],
    }


@app.get("/api/owner/verify")
async def owner_verify(request: Request) -> dict[str, Any]:
    owner_ok = has_owner_access(request.headers.get("x-owner-key"))
    if not owner_ok:
        raise HTTPException(status_code=401, detail="Invalid owner key.")
    return {"owner": True, "unlimited": True, "turnstile_bypass": True}


@app.get("/api/owner/stats")
async def owner_stats(request: Request) -> dict[str, Any]:
    if not has_owner_access(request.headers.get("x-owner-key")):
        raise HTTPException(status_code=401, detail="Owner key required.")
    with _stats_lock:
        data = dict(_load_stats_unlocked())
    with _jobs_lock:
        active_jobs = sum(1 for j in _jobs.values() if j.get("status") not in {"ready", "error"})
        stored_jobs = len(_jobs)
    with _preview_cache_lock:
        cache_entries = len(_preview_cache)

    top_platforms = sorted(
        (data.get("platforms") or {}).items(), key=lambda kv: kv[1], reverse=True
    )[:10]
    top_resolutions = sorted(
        (data.get("resolutions") or {}).items(), key=lambda kv: kv[1], reverse=True
    )[:10]
    return {
        "total_downloads": data.get("total_downloads", 0),
        "public_downloads": data.get("public_downloads", 0),
        "owner_downloads": data.get("owner_downloads", 0),
        "single_jobs": data.get("single_jobs", 0),
        "bulk_jobs": data.get("bulk_jobs", 0),
        "live_jobs": data.get("live_jobs", 0),
        "failed_downloads": data.get("failed_downloads", 0),
        "preview_requests": data.get("preview_requests", 0),
        "preview_cache_hits": data.get("preview_cache_hits", 0),
        "top_platforms": [{"platform": k, "count": v} for k, v in top_platforms],
        "top_resolutions": [{"resolution": k, "count": v} for k, v in top_resolutions],
        "formats": data.get("formats", {}),
        "active_jobs": active_jobs,
        "stored_jobs": stored_jobs,
        "preview_cache_entries": cache_entries,
        "updated_at": data.get("updated_at"),
    }


@app.post("/api/preview")
async def preview_video(payload: PreviewRequest, request: Request, response: Response) -> dict[str, Any]:
    cookie_file: str | None = None
    try:
        cookie_file = prepare_cookie_file()
        data, cache_hit = await run_in_threadpool(extract_video_preview, str(payload.url), cookie_file)
        record_stat(preview=True, cache_hit=cache_hit)
        response.headers["Cache-Control"] = "public, max-age=120"
        owner_bypass = has_owner_access(request.headers.get("x-owner-key"))
        if not owner_bypass:
            response.headers["X-RateLimit-Limit"] = str(DOWNLOADS_PER_IP)
            response.headers["X-RateLimit-Remaining"] = str(get_remaining_quota(get_client_ip(request)))
        return data
    except Exception as error:
        logger.exception("Video preview request failed")
        raise HTTPException(
            status_code=422,
            detail="Could not load a preview for this link. You can still try downloading it.",
        ) from error
    finally:
        if cookie_file:
            Path(cookie_file).unlink(missing_ok=True)


@app.get("/api/thumbnail")
async def proxy_thumbnail(url: str = Query(..., min_length=8, max_length=2048)) -> Response:
    """SSRF-guarded proxy so mobile users can save cross-origin thumbnails directly."""
    try:
        current_url = validate_public_http_url_str(url)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error

    try:
        async with httpx.AsyncClient(timeout=12.0, follow_redirects=False) as client:
            for _ in range(4):
                resp = await client.get(
                    current_url,
                    headers={"User-Agent": "Mozilla/5.0 (compatible; yyyclips/2.0)"},
                )
                if resp.status_code in {301, 302, 303, 307, 308}:
                    location = resp.headers.get("location")
                    if not location:
                        raise HTTPException(status_code=400, detail="Invalid thumbnail redirect.")
                    current_url = validate_public_http_url_str(urljoin(current_url, location))
                    continue
                if resp.status_code >= 400:
                    raise HTTPException(status_code=404, detail="Thumbnail could not be fetched.")
                content_type = (resp.headers.get("content-type") or "").split(";")[0].strip().lower()
                if not content_type.startswith("image/"):
                    raise HTTPException(status_code=415, detail="Source URL did not return an image.")
                if len(resp.content) > MAX_THUMBNAIL_BYTES:
                    raise HTTPException(status_code=413, detail="Thumbnail exceeds size limit.")
                ext = "jpg"
                if "png" in content_type:
                    ext = "png"
                elif "webp" in content_type:
                    ext = "webp"
                elif "gif" in content_type:
                    ext = "gif"
                return Response(
                    content=resp.content,
                    media_type=content_type,
                    headers={
                        "Content-Disposition": f'attachment; filename="yyyclips-thumbnail.{ext}"',
                        "Cache-Control": "public, max-age=86400",
                        "X-Content-Type-Options": "nosniff",
                    },
                )
    except HTTPException:
        raise
    except Exception as error:
        logger.warning("Thumbnail proxy failed: %s", error)
        raise HTTPException(status_code=422, detail="Could not download thumbnail from source.") from error
    raise HTTPException(status_code=422, detail="Too many redirects while fetching thumbnail.")


@app.post("/api/bulk-links")
async def resolve_bulk_links(payload: BulkLinksRequest, request: Request) -> dict[str, Any]:
    owner_bypass = has_owner_access(request.headers.get("x-owner-key"))
    await verify_turnstile_if_enabled(request, payload.turnstile_token, owner_bypass)
    if not owner_bypass and len(payload.urls) > MAX_STANDARD_BULK:
        raise HTTPException(
            status_code=422,
            detail=f"Standard access supports up to {MAX_STANDARD_BULK} links per batch.",
        )
    valid_urls: list[str] = []
    for raw in payload.urls:
        try:
            valid_urls.append(validate_public_http_url_str(raw))
        except ValueError as err:
            raise HTTPException(status_code=422, detail=str(err)) from err

    cookie_file: str | None = None
    try:
        cookie_file = prepare_cookie_file()

        def _resolve_all() -> list[dict[str, Any]]:
            items: list[dict[str, Any] | None] = [None] * len(valid_urls)
            with ThreadPoolExecutor(max_workers=min(BULK_MAX_WORKERS, len(valid_urls))) as pool:
                future_map = {
                    pool.submit(
                        extract_direct_link,
                        u,
                        payload.quality,
                        payload.fps,
                        payload.audio_format,
                        cookie_file,
                    ): i
                    for i, u in enumerate(valid_urls)
                }
                for fut in as_completed(future_map):
                    idx = future_map[fut]
                    try:
                        items[idx] = {"ok": True, **fut.result()}
                    except Exception as err:
                        items[idx] = {
                            "ok": False,
                            "source_url": valid_urls[idx],
                            "platform": detect_platform(valid_urls[idx]),
                            "error": _friendly_download_error(err, valid_urls[idx]),
                        }
            return [x for x in items if x is not None]

        resolved = await run_in_threadpool(_resolve_all)
        return {"items": resolved}
    finally:
        if cookie_file:
            Path(cookie_file).unlink(missing_ok=True)


@app.post("/api/jobs")
async def create_job(payload: CreateJobRequest, request: Request) -> JSONResponse:
    _cleanup_expired_jobs()
    client_ip = get_client_ip(request)
    owner_bypass = has_owner_access(request.headers.get("x-owner-key"))
    await verify_turnstile_if_enabled(request, payload.turnstile_token, owner_bypass)

    is_live = payload.mode == "live"
    is_bulk = not is_live and (payload.mode == "bulk" or len(payload.urls) > 1)
    if is_bulk and not owner_bypass and len(payload.urls) > MAX_STANDARD_BULK:
        raise HTTPException(
            status_code=422,
            detail=f"Standard access supports up to {MAX_STANDARD_BULK} links per batch. Enter an owner key for unlimited batches.",
        )

    validated_urls: list[str] = []
    for raw in payload.urls:
        try:
            validated_urls.append(validate_public_http_url_str(raw))
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error

    job_id = uuid.uuid4().hex
    now = time()

    if is_live:
        max_sec = LIVE_MAX_SECONDS_OWNER if owner_bypass else LIVE_MAX_SECONDS_STANDARD
        start_sec: float | None = None
        end_sec: float | None = None
        dur_sec: int | None = None
        if payload.clip_mode == "range":
            try:
                start_sec = parse_timestamp_seconds(payload.start_time)
                end_sec = parse_timestamp_seconds(payload.end_time)
            except ValueError as err:
                raise HTTPException(status_code=422, detail=str(err)) from err
            if end_sec <= start_sec:
                raise HTTPException(status_code=422, detail="End time must be after start time.")
            if max_sec is not None and end_sec - start_sec > max_sec:
                mins = max_sec // 60
                raise HTTPException(
                    status_code=422,
                    detail=f"Standard clips are limited to {mins} minutes. Choose a shorter range or activate an owner key.",
                )
        else:
            dur_sec = int(payload.duration_seconds or 60)
            if max_sec is not None and dur_sec > max_sec:
                mins = max_sec // 60
                raise HTTPException(
                    status_code=422,
                    detail=f"Standard live recording is limited to {mins} minutes. Choose a shorter duration or activate an owner key.",
                )

        attempt = None if owner_bypass else reserve_live_slot(client_ip)
        with _jobs_lock:
            _jobs[job_id] = {
                "job_id": job_id,
                "mode": "live",
                "status": "queued",
                "progress": 0.0,
                "speed_bps": None,
                "eta_seconds": None,
                "filename": None,
                "size_bytes": None,
                "error": None,
                "warning": None,
                "owner_bypass": owner_bypass,
                "created_at": now,
                "updated_at": now,
                "items": [],
            }
        _job_executor.submit(
            _run_live_job,
            job_id,
            validated_urls[0],
            payload.quality,
            payload.fps,
            payload.audio_bitrate,
            payload.audio_format,
            payload.clip_mode,
            start_sec,
            end_sec,
            dur_sec,
            client_ip,
            attempt,
            owner_bypass,
        )
        live_headers = {"Cache-Control": "no-store"}
        if not owner_bypass:
            live_headers["X-RateLimit-Limit"] = str(LIVE_USES_PER_IP)
            live_headers["X-RateLimit-Remaining"] = str(get_remaining_live_quota(client_ip))
        return JSONResponse(
            status_code=202,
            content={"job_id": job_id, "mode": "live", "owner_bypass": owner_bypass},
            headers=live_headers,
        )

    if not is_bulk:
        single_req = DownloadRequest(
            url=validated_urls[0],
            quality=payload.quality,
            fps=payload.fps,
            audio_bitrate=payload.audio_bitrate,
            audio_format=payload.audio_format,
            legacy_ios=payload.legacy_ios,
        )
        attempt = None if owner_bypass else reserve_download_slot(client_ip)
        with _jobs_lock:
            _jobs[job_id] = {
                "job_id": job_id,
                "mode": "single",
                "status": "queued",
                "progress": 0.0,
                "speed_bps": None,
                "eta_seconds": None,
                "filename": None,
                "size_bytes": None,
                "error": None,
                "warning": None,
                "owner_bypass": owner_bypass,
                "legacy_ios": payload.legacy_ios,
                "created_at": now,
                "updated_at": now,
                "items": [],
            }
        _job_executor.submit(_run_single_job, job_id, single_req, client_ip, attempt, owner_bypass)
    else:
        attempts: list[float] = []
        if not owner_bypass:
            try:
                for _ in validated_urls:
                    attempts.append(reserve_download_slot(client_ip))
            except HTTPException:
                for a in attempts:
                    release_download_slot(client_ip, a)
                raise
        items = [
            {
                "index": i,
                "url": u,
                "platform": detect_platform(u),
                "status": "queued",
                "progress": 0.0,
                "filename": None,
                "error": None,
            }
            for i, u in enumerate(validated_urls)
        ]
        with _jobs_lock:
            _jobs[job_id] = {
                "job_id": job_id,
                "mode": "bulk",
                "status": "queued",
                "progress": 0.0,
                "speed_bps": None,
                "eta_seconds": None,
                "filename": None,
                "size_bytes": None,
                "error": None,
                "warning": None,
                "owner_bypass": owner_bypass,
                "created_at": now,
                "updated_at": now,
                "items": items,
            }
        _job_executor.submit(
            _run_bulk_job,
            job_id,
            validated_urls,
            payload.quality,
            payload.fps,
            payload.audio_bitrate,
            payload.audio_format,
            client_ip,
            attempts,
            owner_bypass,
        )

    headers = {"Cache-Control": "no-store"}
    if not owner_bypass:
        headers["X-RateLimit-Limit"] = str(DOWNLOADS_PER_IP)
        headers["X-RateLimit-Remaining"] = str(get_remaining_quota(client_ip))
    return JSONResponse(
        status_code=202,
        content={"job_id": job_id, "mode": "bulk" if is_bulk else "single", "owner_bypass": owner_bypass},
        headers=headers,
    )


@app.get("/api/jobs/{job_id}")
async def get_job_status(job_id: str, response: Response) -> dict[str, Any]:
    response.headers["Cache-Control"] = "no-store"
    with _jobs_lock:
        job = _jobs.get(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found or expired.")
        public_view = {
            "job_id": job["job_id"],
            "mode": job["mode"],
            "status": job["status"],
            "progress": job["progress"],
            "speed_bps": job.get("speed_bps"),
            "eta_seconds": job.get("eta_seconds"),
            "filename": job.get("filename"),
            "size_bytes": job.get("size_bytes"),
            "error": job.get("error"),
            "warning": job.get("warning"),
            "items": job.get("items", []),
            "succeeded_count": job.get("succeeded_count"),
            "failed_count": job.get("failed_count"),
            "download_url": f"/api/jobs/{job_id}/file" if job["status"] == "ready" else None,
        }
    return public_view


@app.get("/api/jobs/{job_id}/file")
async def download_job_file(
    job_id: str,
    background_tasks: BackgroundTasks,
    inline: bool = Query(default=False),
) -> FileResponse:
    with _jobs_lock:
        job = _jobs.get(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Download link expired. Please prepare the video again.")
        if job.get("status") != "ready" or not job.get("file_path"):
            raise HTTPException(status_code=409, detail="Download is not ready yet.")
        file_path = Path(job["file_path"])
        media_type = job.get("media_type") or "application/octet-stream"
        filename = job.get("filename") or file_path.name
        workdir = Path(job["workdir"]) if job.get("workdir") else file_path.parent
        cleanup_delay = 300 if job.get("legacy_ios") else 90
        already_scheduled = bool(job.get("cleanup_scheduled"))
        if not already_scheduled:
            job["cleanup_scheduled"] = True

    if not file_path.is_file():
        raise HTTPException(status_code=404, detail="Download file is no longer available.")

    if not already_scheduled:
        background_tasks.add_task(_schedule_delayed_cleanup, job_id, workdir, cleanup_delay)

    return FileResponse(
        path=file_path,
        media_type=media_type,
        filename=filename,
        content_disposition_type="inline" if inline else "attachment",
        headers={
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
        background=background_tasks,
    )


# ----------------------------- Legacy Sync Endpoints (Preserved) -----------------------------

@app.post("/api/download")
async def download_video(payload: DownloadRequest, background_tasks: BackgroundTasks, request: Request) -> FileResponse:
    client_ip = get_client_ip(request)
    owner_bypass = has_owner_access(request.headers.get("x-owner-key"))
    await verify_turnstile_if_enabled(request, payload.turnstile_token, owner_bypass)
    logger.info("Download request owner_bypass=%s", owner_bypass)
    attempt = None if owner_bypass else reserve_download_slot(client_ip)
    workdir: Path | None = None
    cookie_file: str | None = None
    try:
        workdir = Path(tempfile.mkdtemp(prefix=f"yyy-download-{uuid.uuid4().hex}-", dir="/tmp"))
        cookie_file = prepare_cookie_file()
        output, media_type, filename = await run_in_threadpool(process_download, payload, workdir, cookie_file)
        record_stat(
            download_platform=detect_platform(str(payload.url)),
            resolution="audio" if payload.quality == "audio" else payload.quality,
            fmt=payload.audio_format if payload.quality == "audio" else "mp4",
            owner=owner_bypass,
            bulk=False,
        )
        background_tasks.add_task(shutil.rmtree, workdir, ignore_errors=True)
        return FileResponse(
            path=output,
            media_type=media_type,
            filename=filename,
            headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"},
            background=background_tasks,
        )
    except Exception as error:
        if workdir is not None:
            shutil.rmtree(workdir, ignore_errors=True)
        if attempt is not None:
            release_download_slot(client_ip, attempt)
        record_stat(failed=True)
        logger.exception("Download request failed")
        if isinstance(error, HTTPException):
            raise
        raise HTTPException(
            status_code=422,
            detail=_friendly_download_error(error, str(payload.url)),
        ) from error
    finally:
        if cookie_file:
            Path(cookie_file).unlink(missing_ok=True)


@app.post("/api/bulk-download")
async def download_videos(payload: BulkDownloadRequest, background_tasks: BackgroundTasks, request: Request) -> FileResponse:
    client_ip = get_client_ip(request)
    owner_bypass = has_owner_access(request.headers.get("x-owner-key"))
    await verify_turnstile_if_enabled(request, payload.turnstile_token, owner_bypass)
    attempts: list[float] = []
    workdir: Path | None = None
    cookie_file: str | None = None
    if not owner_bypass and len(payload.urls) > MAX_STANDARD_BULK:
        raise HTTPException(
            status_code=422,
            detail=f"Standard access supports up to {MAX_STANDARD_BULK} links per batch.",
        )

    try:
        urls = [str(PreviewRequest(url=url).url) for url in payload.urls]
        if not owner_bypass:
            for _ in urls:
                attempts.append(reserve_download_slot(client_ip))

        workdir = Path(tempfile.mkdtemp(prefix=f"yyy-bulk-{uuid.uuid4().hex}-", dir="/tmp"))
        cookie_file = prepare_cookie_file()
        archive = workdir / "yyy-bulk-download.zip"

        def _run_concurrent_bulk() -> list[tuple[int, Path, str]]:
            out_items: list[tuple[int, Path, str]] = []
            with ThreadPoolExecutor(max_workers=min(BULK_MAX_WORKERS, max(1, len(urls)))) as pool:
                def _one(idx: int, u: str) -> tuple[int, Path, str]:
                    item_dir = workdir / f"item-{idx + 1:02d}"
                    item_dir.mkdir(parents=True, exist_ok=True)
                    item_request = DownloadRequest(
                        url=u,
                        quality=payload.quality,
                        fps=payload.fps,
                        audio_bitrate=payload.audio_bitrate,
                        audio_format=payload.audio_format,
                    )
                    out_path, _, nice_name = process_download(item_request, item_dir, cookie_file)
                    record_stat(
                        download_platform=detect_platform(u),
                        resolution="audio" if payload.quality == "audio" else payload.quality,
                        fmt=payload.audio_format if payload.quality == "audio" else "mp4",
                        owner=owner_bypass,
                        bulk=True,
                    )
                    return idx, out_path, nice_name

                futures = [pool.submit(_one, i, u) for i, u in enumerate(urls)]
                for fut in as_completed(futures):
                    out_items.append(fut.result())
            out_items.sort(key=lambda x: x[0])
            return out_items

        items = await run_in_threadpool(_run_concurrent_bulk)
        with ZipFile(archive, "w", compression=ZIP_STORED) as bundle:
            for idx, output, nice_name in items:
                bundle.write(output, arcname=f"{idx + 1:02d}-{nice_name}")
                shutil.rmtree(output.parent, ignore_errors=True)

        background_tasks.add_task(shutil.rmtree, workdir, ignore_errors=True)
        return FileResponse(
            path=archive,
            media_type="application/zip",
            filename=archive.name,
            headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"},
            background=background_tasks,
        )
    except Exception as error:
        if workdir is not None:
            shutil.rmtree(workdir, ignore_errors=True)
        for attempt in attempts:
            release_download_slot(client_ip, attempt)
        record_stat(failed=True)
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
