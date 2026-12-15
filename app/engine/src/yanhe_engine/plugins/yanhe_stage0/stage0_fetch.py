"""Stage 0 compliant Yanhe Classroom media acquisition, HLS muxing, and local pass-through."""

from __future__ import annotations

import hashlib
import json
import re
import secrets
import shutil
import subprocess
import tempfile
import threading
import time
import uuid
from collections.abc import Callable, Mapping
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urljoin, urlparse

import httpx

from yanhe_engine.kernel.cancel import check_cancelled
from yanhe_engine.plugins.yanhe_stage0.config import is_placeholder_secret, load_config
from yanhe_engine.plugins.yanhe_stage0.media import (
    detect_audio_loudness,
    discover_binaries,
    extract_audio_copy,
    mux_hls_copy,
    probe_media,
)
from yanhe_engine.plugins.yanhe_stage0.models import MediaBinaries, MediaConfig, PipelineConfig, SessionMeta

__all__ = [
    "HlsDownloadResult",
    "ParsedSessionStreams",
    "Stage0AuthError",
    "Stage0ConfigError",
    "Stage0Error",
    "Stage0FetchError",
    "build_yanhe_headers",
    "download_and_rewrite_hls",
    "get_stage0_guide_text",
    "parse_session_payload",
    "probe_hls_start_time",
    "run_stage0",
]

_TS_LOCK = threading.Lock()
_LAST_TS_MS = 0

_URI_ATTR_RE = re.compile(r'URI="([^"]+)"', flags=re.IGNORECASE)
_BANDWIDTH_RE = re.compile(r"BANDWIDTH=(\d+)", flags=re.IGNORECASE)
_METHOD_NONE_RE = re.compile(r"METHOD=NONE\b", flags=re.IGNORECASE)
_EXTINF_RE = re.compile(r"^#EXTINF:\s*([0-9]+(?:\.[0-9]+)?)", flags=re.IGNORECASE)
_REDIRECT_STATUS_CODES = frozenset({301, 302, 303, 307, 308})

_EMBEDDED_STAGE0_GUIDE = """# 延河课堂 Stage 0 合法凭证获取与使用指引

## 1. 合规使用声明
- 本工具仅用于个人学习与课程笔记整理，必须基于用户本人合法选修或获得授课授权的课程回放。
- 严格遵循课程平台访问控制：仅使用合法登录后生成的 `auth.token` 与 `session_id` 会话凭证；
  禁止任何权限篡改、绕过鉴权或未经授权的二次分发行为。

## 2. 获取合法 `auth.token`（浏览器 DevTools）
1. 在浏览器中访问 `https://www.yanhekt.cn`（或学校统一身份认证 CAS SSO 入口）并完成本人账号登录。
2. 按 `F12` 打开浏览器开发者工具，切换到 **Console（控制台）** 或 **Application -> Local Storage**。
3. 在控制台中执行以下只读命令提取当前会话的 `auth.token`：
   ```javascript
   JSON.parse(localStorage.getItem("auth") || "{}").token
   ```
   （也可在 `Application -> Local Storage` 下查看 `auth` 中的 `token` 字段，
   或执行 `JSON.parse(localStorage.auth).token`。）
4. 将复制得到的 Token 配置到环境变量或 CLI 参数：
   - PowerShell：`setx` 或临时设置 `$env:YANHE_AUTH_TOKEN="<你的合法token>"`
   - 命令行传参：`--token "<你的合法token>"`

## 3. 获取课次 `session_id`
1. 打开目标课程的回放页面，观察浏览器地址栏 URL 中的课次编号
   （如 `id=` / `session_id=` 或路径末尾数字）。
2. 或在 DevTools 的 **Network（网络）** 面板筛选 `course/session`，
   从请求路径 `v1/course/session/{session_id}` 中读取对应的 `session_id`。

## 4. 校外网络与校园 VPN / 代理排查
- **校外访问**：延河课堂资源接口通常校验校园网访问策略，校外环境请先连接学校校园 VPN。
- **代理冲突**：若出现超时或 `403` 错误，请检查并暂时关闭系统 HTTP/HTTPS 代理，
  或将 `yanhekt.cn` 加入代理直连白名单。
- **凭证过期**：若接口返回 HTTP `401` 或 `403`，工具会立即中止拉流并拒绝写入媒体文件；
  请重新在浏览器完成 CAS SSO 登录并刷新 `auth.token`。

## 5. 本地音视频直通模式（免拉流）
若您已拥有本地合法课程录播文件，可直接跳过 Stage 0 在线拉流，运行 Stage 1–3：
```bash
yanhe-notes run --input path/to/lecture.mp4 --output ./out
```
若需同时传入独立音轨：
```bash
yanhe-notes run --input path/to/vga.mp4 --audio path/to/audio.aac --output ./out
```
"""


class Stage0Error(RuntimeError):
    """Base error for Stage 0 media acquisition."""


class Stage0ConfigError(Stage0Error, ValueError):
    """Raised when Stage 0 inputs or configuration are missing or invalid."""


class Stage0AuthError(Stage0Error):
    """Raised when auth.token is missing/placeholder or permission check fails."""


class Stage0FetchError(Stage0Error):
    """Raised when Yanhe API or HLS download/muxing fails."""


@dataclass(slots=True)
class ParsedSessionStreams:
    """Normalized stream metadata parsed from `/v1/course/session/{session_id}`."""

    session_id: str
    course_name: str
    has_vga: bool
    vga_url: str | None = None
    video_url: str | None = None
    audio_url: str | None = None


@dataclass(slots=True)
class HlsDownloadResult:
    """Result of downloading and rewriting an HLS playlist locally."""

    local_m3u8: Path
    duration_sec: float
    segment_count: int
    key_count: int
    source_url: str


def get_stage0_guide_text() -> str:
    """Return the Stage 0 user compliance and credential guide markdown."""
    doc_path = Path(__file__).resolve().parents[2] / "docs" / "STAGE0_GUIDE.md"
    if doc_path.is_file():
        text = doc_path.read_text(encoding="utf-8").strip()
        if text:
            return text
    return _EMBEDDED_STAGE0_GUIDE.strip()


def _next_timestamp_ms() -> str:
    global _LAST_TS_MS
    with _TS_LOCK:
        now_ms = int(time.time() * 1000)
        if now_ms <= _LAST_TS_MS:
            now_ms = _LAST_TS_MS + 1
        _LAST_TS_MS = now_ms
        return str(now_ms)


_YANHE_WEB_SIGNATURE_SALT = "1138b69dfef641d9d7ba49137d2d4875"
_YANHE_VIDEO_PATH_SALT = "c3d47d7b3aa8caf2983b313cb6cd142f"
_YANHE_WEB_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36"
)


def build_yanhe_headers(token: str, method: str = "GET", path: str = "/") -> dict[str, str]:
    """Build per-request Yanhe API headers with fresh dynamic Xclient-Timestamp/Signature."""
    if is_placeholder_secret(token):
        raise Stage0AuthError("Cannot sign Yanhe API request with an empty or placeholder token.")
    cleaned_token = token.strip()
    ts = _next_timestamp_ms()
    nonce = secrets.token_hex(8)
    raw_sig = f"{ts}:{method.upper()}:{path}:{nonce}:{cleaned_token}".encode()
    signature = hashlib.sha256(raw_sig).hexdigest()
    return {
        "Authorization": f"Bearer {cleaned_token}",
        "X-Auth-Token": cleaned_token,
        "Xclient-Timestamp": ts,
        "Xclient-Signature": signature,
        "Accept": "application/json",
    }


def build_yanhe_web_headers(token: str) -> dict[str, str]:
    """Build headers matching the live Yanhe web client (`cbiz.yanhekt.cn`)."""
    if is_placeholder_secret(token):
        raise Stage0AuthError("Cannot sign Yanhe API request with an empty or placeholder token.")
    cleaned_token = token.strip()
    ts = str(int(time.time()))
    sig = hashlib.md5(f"{_YANHE_WEB_SIGNATURE_SALT}_v1_undefined".encode()).hexdigest()
    return {
        "Authorization": f"Bearer {cleaned_token}",
        "Accept": "application/json, text/plain, */*",
        "Content-Type": "application/json",
        "Origin": "https://www.yanhekt.cn",
        "Referer": "https://www.yanhekt.cn/",
        "User-Agent": _YANHE_WEB_UA,
        "X-TRACE-ID": str(uuid.uuid4()).upper(),
        "Xdomain-Client": "web_user",
        "xclient-timestamp": ts,
        "xclient-signature": sig,
        "xclient-version": "v1",
    }


def _sign_yanhe_video_url(
    url: str,
    video_token: str | None,
    *,
    insert_path_hash: bool = True,
) -> str:
    """Apply Yanhe `cvideo.yanhekt.cn` path hash and `Xvideo_Token` query params."""
    if not video_token:
        return url
    parsed = urlparse(url)
    if "yanhekt.cn" not in parsed.netloc.lower():
        return url
    base_no_query = parsed._replace(query="", fragment="").geturl()
    if insert_path_hash and f"/{_YANHE_VIDEO_PATH_SALT}/" not in parsed.path:
        slash_idx = base_no_query.rfind("/")
        if slash_idx > len(f"{parsed.scheme}://{parsed.netloc}"):
            base_no_query = (
                f"{base_no_query[:slash_idx]}/{_YANHE_VIDEO_PATH_SALT}{base_no_query[slash_idx:]}"
            )
    ts = str(int(time.time()))
    sig = hashlib.md5(f"{_YANHE_WEB_SIGNATURE_SALT}_v1_{ts}".encode()).hexdigest()
    return (
        f"{base_no_query}?Xvideo_Token={video_token}"
        f"&Xclient_Timestamp={ts}&Xclient_Signature={sig}"
        "&Xclient_Version=v1&Platform=yhkt_user"
    )


def _clean_str(value: Any) -> str | None:
    if isinstance(value, str):
        stripped = value.strip()
        return stripped if stripped else None
    return None


def _extract_url(value: Any) -> str | None:
    direct = _clean_str(value)
    if direct is not None:
        return direct
    if isinstance(value, Mapping):
        for key in ("url", "m3u8", "hls", "src", "play_url", "playUrl"):
            candidate = _clean_str(value.get(key))
            if candidate is not None:
                return candidate
    return None


def _parse_api_code(raw_code: Any) -> int | None:
    """Strictly parse Yanhe API `code` values, rejecting booleans and invalid strings."""
    if raw_code is None:
        return None
    if isinstance(raw_code, bool):
        raise Stage0FetchError(f"Invalid boolean API status code: {raw_code!r}")
    if isinstance(raw_code, int):
        return raw_code
    if isinstance(raw_code, str):
        stripped = raw_code.strip()
        if re.fullmatch(r"[+-]?\d+", stripped):
            return int(stripped)
        raise Stage0FetchError(f"Unparseable string API status code: {raw_code!r}")
    raise Stage0FetchError(
        f"Unsupported API status code type {type(raw_code).__name__}: {raw_code!r}"
    )


def parse_session_payload(payload: Mapping[str, Any], session_id: str) -> ParsedSessionStreams:
    """Defensively parse flat or nested `video_ids` Yanhe session JSON payloads."""
    parsed_code = _parse_api_code(payload.get("code"))
    if parsed_code is not None and parsed_code not in (0, 200):
        msg = _clean_str(payload.get("message")) or _clean_str(payload.get("msg")) or "API error"
        if parsed_code in (401, 403):
            raise Stage0AuthError(f"Yanhe session request denied (code={parsed_code}): {msg}")
        raise Stage0FetchError(f"Yanhe session request failed (code={parsed_code}): {msg}")

    raw_data = payload.get("data")
    data: Mapping[str, Any] = raw_data if isinstance(raw_data, Mapping) else payload

    resolved_sid = (
        _clean_str(data.get("session_id"))
        or _clean_str(data.get("id"))
        or str(data.get("session_id") or data.get("id") or "").strip()
        or session_id
    )

    course_obj = data.get("course")
    nested_course_name = (
        (
            _clean_str(course_obj.get("name_zh"))
            or _clean_str(course_obj.get("name"))
            or _clean_str(course_obj.get("title"))
        )
        if isinstance(course_obj, Mapping)
        else None
    )
    course_name = (
        _clean_str(data.get("course_name"))
        or _clean_str(data.get("courseName"))
        or _clean_str(data.get("name_zh"))
        or nested_course_name
        or _clean_str(data.get("title"))
        or _clean_str(data.get("name"))
        or "Unknown Course"
    )

    vga_url = (
        _extract_url(data.get("vga_url"))
        or _extract_url(data.get("vga"))
        or _extract_url(data.get("vga_origin"))
    )
    video_url = (
        _extract_url(data.get("video_url"))
        or _extract_url(data.get("video"))
        or _extract_url(data.get("main"))
        or _extract_url(data.get("main_origin"))
    )
    audio_url = (
        _extract_url(data.get("audio_url"))
        or _extract_url(data.get("audio"))
        or _extract_url(data.get("audio_origin"))
    )

    visited: set[int] = set()
    max_depth = 16

    def _consume_node(node: Any, depth: int = 0) -> None:
        nonlocal vga_url, video_url, audio_url
        if depth > max_depth:
            return
        if vga_url is not None and video_url is not None and audio_url is not None:
            return

        if isinstance(node, (list, tuple)):
            node_id = id(node)
            if node_id in visited:
                return
            visited.add(node_id)
            for item in node:
                _consume_node(item, depth + 1)
            return

        if not isinstance(node, Mapping):
            return
        node_id = id(node)
        if node_id in visited:
            return
        visited.add(node_id)

        if vga_url is None:
            vga_url = _extract_url(node.get("vga_url")) or _extract_url(node.get("vga"))
        if video_url is None:
            video_url = _extract_url(node.get("video_url")) or _extract_url(node.get("video"))
        if audio_url is None:
            audio_url = _extract_url(node.get("audio_url")) or _extract_url(node.get("audio"))

        role = (_clean_str(node.get("type")) or _clean_str(node.get("name")) or "").lower()
        entry_url = _extract_url(node)
        if entry_url is not None and role:
            if role in ("vga", "screen", "ppt") and vga_url is None:
                vga_url = entry_url
            elif role in ("video", "camera", "main") and video_url is None:
                video_url = entry_url
            elif role in ("audio", "bluetooth", "bluetooth_aac", "mic") and audio_url is None:
                audio_url = entry_url

        for value in node.values():
            if isinstance(value, (Mapping, list, tuple)):
                _consume_node(value, depth + 1)

    for container_key in ("video_ids", "videos", "streams"):
        container = data.get(container_key)
        if isinstance(container, (Mapping, list, tuple)):
            _consume_node(container)

    raw_has_vga = data.get("has_vga")
    if not isinstance(raw_has_vga, bool):
        raw_has_vga = data.get("hasVga")
    has_vga = raw_has_vga if isinstance(raw_has_vga, bool) else (vga_url is not None)

    return ParsedSessionStreams(
        session_id=resolved_sid,
        course_name=course_name,
        has_vga=has_vga,
        vga_url=vga_url,
        video_url=video_url,
        audio_url=audio_url,
    )


def _safe_opt_float(value: Any) -> float | None:
    if value is None:
        return None
    try:
        parsed = float(value)
        return parsed if parsed == parsed else None
    except (TypeError, ValueError):
        return None


def probe_hls_start_time(
    m3u8_path: Path, binaries: MediaBinaries | None = None
) -> tuple[float | None, float | None, float | None]:
    """Probe `(video_start_time, audio_start_time, container_start_time)` of a local `.m3u8`.

    `media.mux_hls_copy` omits `-copyts`, so FFmpeg resets output `.mp4`/`.aac` start_time
    to 0.0. Probing the local rewritten `.m3u8` directly with
    `-protocol_whitelist file,crypto,data -allowed_extensions ALL` preserves the true
    MPEG-TS PTS start times prior to remuxing.
    """
    if not m3u8_path.is_file():
        raise FileNotFoundError(f"HLS manifest not found: {m3u8_path}")

    resolved = binaries or discover_binaries()
    if resolved.ffprobe_path is not None:
        proc = subprocess.run(
            [
                str(resolved.ffprobe_path),
                "-v",
                "error",
                "-protocol_whitelist",
                "file,crypto,data",
                "-allowed_extensions",
                "ALL",
                "-show_format",
                "-show_streams",
                "-of",
                "json",
                str(m3u8_path),
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=False,
        )
        if proc.returncode == 0 and proc.stdout.strip():
            try:
                payload = json.loads(proc.stdout)
                fmt = payload.get("format") or {}
                container_start = _safe_opt_float(fmt.get("start_time"))
                v_start: float | None = None
                a_start: float | None = None
                for stream in payload.get("streams") or []:
                    ctype = str(stream.get("codec_type") or "")
                    s_start = _safe_opt_float(stream.get("start_time"))
                    if ctype == "video" and v_start is None:
                        v_start = s_start if s_start is not None else container_start
                    elif ctype == "audio" and a_start is None:
                        a_start = s_start if s_start is not None else container_start
                return v_start, a_start, container_start
            except json.JSONDecodeError:
                pass

    # PyAV fallback with HLS protocol whitelist options
    import av

    try:
        with av.open(
            str(m3u8_path),
            mode="r",
            options={
                "protocol_whitelist": "file,crypto,data",
                "allowed_extensions": "ALL",
            },
        ) as container:
            container_start = (
                float(container.start_time / av.time_base)
                if container.start_time is not None
                else None
            )
            v_start = None
            a_start = None
            for stream in container.streams:
                ctype = str(getattr(stream, "type", ""))
                tb = stream.time_base
                s_start = (
                    float(stream.start_time * tb)
                    if (stream.start_time is not None and tb is not None)
                    else container_start
                )
                if ctype == "video" and v_start is None:
                    v_start = s_start
                elif ctype == "audio" and a_start is None:
                    a_start = s_start
            return v_start, a_start, container_start
    except Exception as exc:
        raise Stage0FetchError(f"Failed to probe local HLS manifest {m3u8_path}: {exc}") from exc


def _request_with_retry(
    client: httpx.Client,
    url: str,
    *,
    headers: Mapping[str, str] | None = None,
    headers_factory: Callable[[str], Mapping[str, str] | None] | None = None,
    retries: int,
    timeout_sec: float,
    max_redirects: int = 5,
) -> httpx.Response:
    last_exc: Exception | None = None
    attempts = max(1, retries + 1)
    for attempt in range(attempts):
        current_url = url
        retryable_exc: Stage0FetchError | None = None
        cause_exc: Exception | None = None
        try:
            for _ in range(max_redirects + 1):
                req_headers = (
                    headers_factory(current_url) if headers_factory is not None else headers
                )
                resp = client.get(
                    current_url,
                    headers=dict(req_headers) if req_headers else None,
                    timeout=timeout_sec,
                    follow_redirects=False,
                )
                if resp.status_code in _REDIRECT_STATUS_CODES:
                    location = resp.headers.get("location")
                    if not location:
                        raise Stage0FetchError(
                            f"Redirect HTTP {resp.status_code} missing Location header "
                            f"from {current_url}"
                        )
                    current_url = urljoin(current_url, location)
                    continue
                if resp.status_code in (401, 403):
                    raise Stage0AuthError(
                        f"Access denied (HTTP {resp.status_code}) while fetching {current_url}"
                    )
                if resp.status_code >= 500 or resp.status_code == 429:
                    retryable_exc = Stage0FetchError(f"HTTP {resp.status_code} from {current_url}")
                    break
                if resp.status_code >= 400:
                    raise Stage0FetchError(
                        f"HTTP {resp.status_code} while fetching {current_url}"
                    )
                return resp
            else:
                raise Stage0FetchError(
                    f"Too many redirects (>{max_redirects}) while fetching {url}"
                )
        except httpx.HTTPError as exc:
            retryable_exc = Stage0FetchError(f"Network error fetching {current_url}: {exc}")
            cause_exc = exc

        if retryable_exc is not None:
            last_exc = retryable_exc
            if attempt >= attempts - 1:
                if cause_exc is not None:
                    raise retryable_exc from cause_exc
                raise retryable_exc
            time.sleep(min(2.0, 0.2 * (2**attempt)))

    raise Stage0FetchError(f"Failed to fetch {url}: {last_exc}")


def _headers_for_url(
    url: str,
    api_netloc: str,
    token: str | None,
) -> dict[str, str] | None:
    parsed = urlparse(url)
    host = parsed.netloc.lower()
    if host == api_netloc.lower() and token:
        cleaned = token.strip()
        headers = {
            "Authorization": f"Bearer {cleaned}",
            "X-Auth-Token": cleaned,
        }
        if "yanhekt.cn" in host:
            headers.update(
                {
                    "Origin": "https://www.yanhekt.cn",
                    "Referer": "https://www.yanhekt.cn/",
                    "User-Agent": _YANHE_WEB_UA,
                }
            )
        return headers
    if "yanhekt.cn" in host:
        return {
            "Origin": "https://www.yanhekt.cn",
            "Referer": "https://www.yanhekt.cn/",
            "User-Agent": _YANHE_WEB_UA,
        }
    return None


def _api_headers_for_url(
    url: str,
    api_netloc: str,
    token: str,
    method: str,
    default_path: str,
    *,
    live_web: bool = False,
) -> dict[str, str] | None:
    parsed = urlparse(url)
    if parsed.netloc != api_netloc:
        return None
    if live_web:
        return build_yanhe_web_headers(token)
    hop_path = parsed.path or default_path
    return build_yanhe_headers(token, method, hop_path)


def _select_variant_playlist(lines: list[str], base_url: str) -> str | None:
    variants: list[tuple[int, str]] = []
    pending_bandwidth: int | None = None
    for raw_line in lines:
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("#EXT-X-STREAM-INF"):
            m_bw = _BANDWIDTH_RE.search(line)
            pending_bandwidth = int(m_bw.group(1)) if m_bw else 0
            continue
        if pending_bandwidth is not None and not line.startswith("#"):
            variants.append((pending_bandwidth, urljoin(base_url, line)))
            pending_bandwidth = None
    if not variants:
        return None
    variants.sort(key=lambda item: item[0], reverse=True)
    return variants[0][1]


def download_and_rewrite_hls(
    playlist_url: str,
    work_dir: Path,
    *,
    client: httpx.Client,
    media_cfg: MediaConfig,
    api_origin: str,
    token: str | None = None,
    refresh_video_token: Callable[[], str | None] | None = None,
    on_progress: Callable[[int, int], None] | None = None,
    cancel_event: threading.Event | None = None,
) -> HlsDownloadResult:
    """Download an AES-128 HLS playlist, keys, init maps, and segments concurrently."""
    work_dir.mkdir(parents=True, exist_ok=True)
    api_netloc = urlparse(api_origin).netloc or api_origin
    video_token = parse_qs(urlparse(playlist_url).query).get("Xvideo_Token", [None])[0]

    current_url = playlist_url
    playlist_text = ""
    for _ in range(4):
        resp = _request_with_retry(
            client,
            current_url,
            headers_factory=lambda hop_url: _headers_for_url(hop_url, api_netloc, token),
            retries=media_cfg.download_retries,
            timeout_sec=media_cfg.download_timeout_sec,
        )
        current_url = str(resp.url)
        playlist_text = resp.text
        lines = playlist_text.splitlines()
        variant_url = _select_variant_playlist(lines, current_url)
        if variant_url is None:
            break
        current_url = _sign_yanhe_video_url(variant_url, video_token, insert_path_hash=False)
    else:
        raise Stage0FetchError(f"Too many nested master HLS playlists from {playlist_url}")

    key_map: dict[str, str] = {}
    init_map: dict[str, str] = {}
    downloads: list[tuple[str, Path]] = []
    rewritten_lines: list[str] = []
    seg_idx = 0
    total_duration = 0.0

    for raw_line in playlist_text.splitlines():
        line = raw_line.strip()
        if not line:
            rewritten_lines.append("")
            continue

        m_dur = _EXTINF_RE.match(line)
        if m_dur:
            total_duration += float(m_dur.group(1))
            rewritten_lines.append(line)
            continue

        if line.startswith("#EXT-X-KEY"):
            if _METHOD_NONE_RE.search(line):
                rewritten_lines.append(line)
                continue
            m_uri = _URI_ATTR_RE.search(line)
            if m_uri:
                remote_key = _sign_yanhe_video_url(
                    urljoin(current_url, m_uri.group(1)), video_token, insert_path_hash=False
                )
                local_key_name = key_map.get(remote_key)
                if local_key_name is None:
                    local_key_name = f"key_{len(key_map):03d}.bin"
                    key_map[remote_key] = local_key_name
                    downloads.append((remote_key, work_dir / local_key_name))
                line = _URI_ATTR_RE.sub(f'URI="{local_key_name}"', line, count=1)
            rewritten_lines.append(line)
            continue

        if line.startswith("#EXT-X-MAP"):
            m_uri = _URI_ATTR_RE.search(line)
            if m_uri:
                remote_map = _sign_yanhe_video_url(
                    urljoin(current_url, m_uri.group(1)), video_token, insert_path_hash=False
                )
                local_map_name = init_map.get(remote_map)
                if local_map_name is None:
                    local_map_name = f"init_{len(init_map):03d}.mp4"
                    init_map[remote_map] = local_map_name
                    downloads.append((remote_map, work_dir / local_map_name))
                line = _URI_ATTR_RE.sub(f'URI="{local_map_name}"', line, count=1)
            rewritten_lines.append(line)
            continue

        if line.startswith("#"):
            rewritten_lines.append(line)
            continue

        remote_seg = _sign_yanhe_video_url(
            urljoin(current_url, line), video_token, insert_path_hash=False
        )
        seg_suffix = Path(urlparse(remote_seg).path).suffix.lower()
        if seg_suffix not in {".ts", ".m4s", ".mp4", ".aac", ".m4a"}:
            seg_suffix = ".ts"
        local_seg_name = f"seg_{seg_idx:05d}{seg_suffix}"
        seg_idx += 1
        downloads.append((remote_seg, work_dir / local_seg_name))
        rewritten_lines.append(local_seg_name)

    if seg_idx == 0:
        raise Stage0FetchError(f"HLS playlist contains zero media segments: {current_url}")

    token_lock = threading.Lock()
    active_video_token = video_token

    def _build_asset_url(raw_url: str, vtok: str | None) -> str:
        if not vtok:
            return raw_url
        return _sign_yanhe_video_url(raw_url, vtok, insert_path_hash=False)

    def _download_one(item: tuple[str, Path]) -> None:
        nonlocal active_video_token
        check_cancelled(cancel_event)
        asset_url, dest_path = item
        with token_lock:
            vtok = active_video_token
        req_url = _build_asset_url(asset_url, vtok)
        try:
            asset_resp = _request_with_retry(
                client,
                req_url,
                headers_factory=lambda hop_url: _headers_for_url(hop_url, api_netloc, token),
                retries=media_cfg.download_retries,
                timeout_sec=media_cfg.download_timeout_sec,
            )
        except Stage0AuthError:
            if refresh_video_token is None or not vtok:
                raise
            with token_lock:
                if active_video_token == vtok:
                    new_tok = refresh_video_token()
                    if new_tok:
                        active_video_token = new_tok
                refreshed_tok = active_video_token
            if not refreshed_tok:
                raise
            asset_resp = _request_with_retry(
                client,
                _build_asset_url(asset_url, refreshed_tok),
                headers_factory=lambda hop_url: _headers_for_url(hop_url, api_netloc, token),
                retries=media_cfg.download_retries,
                timeout_sec=media_cfg.download_timeout_sec,
            )
        dest_path.write_bytes(asset_resp.content)

    workers = max(1, min(media_cfg.hls_concurrency, len(downloads)))
    total_items = len(downloads)
    done_items = 0
    last_reported_pct = -1
    pool = ThreadPoolExecutor(max_workers=workers)
    try:
        futures = [pool.submit(_download_one, item) for item in downloads]
        for fut in as_completed(futures):
            check_cancelled(cancel_event)
            fut.result()
            done_items += 1
            if on_progress is not None and total_items > 0:
                pct_step = int((done_items * 100) / total_items)
                if done_items == total_items or pct_step >= last_reported_pct + 5:
                    last_reported_pct = pct_step
                    on_progress(done_items, total_items)
    except BaseException:
        pool.shutdown(wait=False, cancel_futures=True)
        raise
    else:
        pool.shutdown(wait=True)

    local_m3u8 = work_dir / "local.m3u8"
    local_m3u8.write_text("\n".join(rewritten_lines) + "\n", encoding="utf-8")

    return HlsDownloadResult(
        local_m3u8=local_m3u8,
        duration_sec=total_duration,
        segment_count=seg_idx,
        key_count=len(key_map),
        source_url=current_url,
    )


def _download_audio_asset(
    audio_url: str,
    dest_path: Path,
    work_dir: Path,
    *,
    client: httpx.Client,
    media_cfg: MediaConfig,
    api_origin: str,
    token: str | None,
    bins: MediaBinaries,
) -> tuple[float | None, float]:
    """Download Bluetooth/standalone audio (HLS `.m3u8` or direct file) to `dest_path`."""
    parsed_path = urlparse(audio_url).path.lower()
    if parsed_path.endswith(".m3u8"):
        dl = download_and_rewrite_hls(
            audio_url,
            work_dir,
            client=client,
            media_cfg=media_cfg,
            api_origin=api_origin,
            token=token,
        )
        _, a_start, c_start = probe_hls_start_time(dl.local_m3u8, bins)
        mux_hls_copy(dl.local_m3u8, dest_path, binaries=bins, allow_network=False)
        return (a_start if a_start is not None else c_start), dl.duration_sec

    api_netloc = urlparse(api_origin).netloc or api_origin
    resp = _request_with_retry(
        client,
        audio_url,
        headers_factory=lambda hop_url: _headers_for_url(hop_url, api_netloc, token),
        retries=media_cfg.download_retries,
        timeout_sec=media_cfg.download_timeout_sec,
    )
    resolved_audio_url = str(resp.url)
    ctype = (resp.headers.get("content-type") or "").lower()
    if "mpegurl" in ctype or resp.text.lstrip().startswith("#EXTM3U"):
        dl = download_and_rewrite_hls(
            resolved_audio_url,
            work_dir,
            client=client,
            media_cfg=media_cfg,
            api_origin=api_origin,
            token=token,
        )
        _, a_start, c_start = probe_hls_start_time(dl.local_m3u8, bins)
        mux_hls_copy(dl.local_m3u8, dest_path, binaries=bins, allow_network=False)
        return (a_start if a_start is not None else c_start), dl.duration_sec

    dest_path.write_bytes(resp.content)
    probe = probe_media(dest_path, bins)
    return probe.audio_start_time, probe.duration_sec


def _run_local_passthrough(
    output_dir: Path,
    local_video: Path,
    local_audio: Path | None,
    session_id: str | None,
    cfg: PipelineConfig,
) -> SessionMeta:
    video_p = Path(local_video)
    if not video_p.is_file():
        raise Stage0ConfigError(f"Local video file does not exist: {video_p}")

    audio_p: Path | None = None
    if local_audio is not None:
        audio_p = Path(local_audio)
        if not audio_p.is_file():
            raise Stage0ConfigError(f"Local audio file does not exist: {audio_p}")

    bins = discover_binaries(cfg)
    v_probe = probe_media(video_p, bins)
    if not v_probe.has_video:
        raise Stage0ConfigError(f"Local video file contains no video stream: {video_p}")
    a_probe = probe_media(audio_p, bins) if audio_p is not None else None
    if a_probe is not None and not a_probe.has_audio:
        raise Stage0ConfigError(f"Local audio file contains no audio stream: {audio_p}")

    if a_probe is not None:
        offset = v_probe.compute_audio_vga_offset(a_probe)
    elif v_probe.has_audio:
        offset = v_probe.compute_audio_vga_offset()
    else:
        offset = 0.0

    duration_sec = v_probe.duration_sec
    if duration_sec <= 0.0 and a_probe is not None:
        duration_sec = a_probe.duration_sec

    resolved_sid = (session_id or video_p.stem or "local_session").strip()
    course_name = video_p.stem or "Local Lecture"

    output_dir.mkdir(parents=True, exist_ok=True)
    meta = SessionMeta(
        session_id=resolved_sid,
        course_name=course_name,
        duration_sec=duration_sec,
        has_vga=True,
        audio_source="local",
        audio_vga_offset_sec=offset,
        source_url=None,
        video_path=str(video_p.resolve()),
        audio_path=str(audio_p.resolve()) if audio_p is not None else None,
    )
    (output_dir / "session_meta.json").write_text(
        meta.model_dump_json(indent=2), encoding="utf-8"
    )
    return meta


def run_stage0(
    output_dir: Path,
    *,
    session_id: str | None = None,
    token: str | None = None,
    local_video: Path | None = None,
    local_audio: Path | None = None,
    config: PipelineConfig | None = None,
    on_progress: Callable[[dict[str, Any]], None] | None = None,
    cancel_event: threading.Event | None = None,
) -> SessionMeta:
    """Acquire Stage 0 lecture media compliantly or pass through local media."""
    cfg = config or load_config()

    if local_video is not None:
        return _run_local_passthrough(output_dir, local_video, local_audio, session_id, cfg)

    cleaned_sid = (session_id or "").strip()
    if not cleaned_sid:
        raise Stage0ConfigError(
            "session_id is required when local_video is not provided."
        )

    resolved_token = token or cfg.stage0.auth_token or cfg.yanhe_auth_token
    if is_placeholder_secret(resolved_token):
        raise Stage0AuthError(
            "Valid Yanhe auth.token is required. Run `yanhe-notes guide` or see "
            "docs/STAGE0_GUIDE.md for legitimate CAS SSO token extraction."
        )
    assert resolved_token is not None

    api_base = cfg.stage0.api_base_url.rstrip("/")
    api_origin = urlparse(api_base).netloc or api_base
    is_live_yanhe = "yanhekt.cn" in api_origin.lower()

    with httpx.Client(
        timeout=cfg.stage0.request_timeout_sec, follow_redirects=False
    ) as client:
        # 1. Mandatory compliance pre-flight check before fetching session or HLS assets
        perm_path = "/v1/auth/permission"
        perm_url = (
            f"{api_base}{perm_path}?type=1&relevant_id={cleaned_sid}"
            if is_live_yanhe
            else f"{api_base}{perm_path}"
        )
        perm_resp = _request_with_retry(
            client,
            perm_url,
            headers_factory=lambda hop_url: _api_headers_for_url(
                hop_url, api_origin, resolved_token, "GET", perm_path, live_web=is_live_yanhe
            ),
            retries=0,
            timeout_sec=cfg.stage0.request_timeout_sec,
        )
        try:
            perm_json = perm_resp.json()
        except Exception as exc:
            raise Stage0FetchError(f"Invalid JSON from {perm_path}: {exc}") from exc

        if isinstance(perm_json, Mapping):
            perm_code = _parse_api_code(perm_json.get("code"))
            if perm_code is not None and perm_code not in (0, 200):
                perm_msg = (
                    _clean_str(perm_json.get("message"))
                    or _clean_str(perm_json.get("msg"))
                    or "Access denied"
                )
                raise Stage0AuthError(
                    f"延河课堂权限校验未通过（状态码 {perm_code}：{perm_msg}），请检查登录 Token 是否有效或确认账号有权限观看该课次"
                )
            perm_data = perm_json.get("data", perm_json)
            if isinstance(perm_data, Mapping) and perm_data.get("allowed") is False:
                raise Stage0AuthError(
                    "延河课堂权限校验未通过（Token 可能已过期/未配置，或当前账号无权观看该课次），请前往「系统设置」重新保存延河课堂 Token 后重试"
                )

        # 2. Optional video play token request (tolerate 404 on minimal servers, fail on 401/403)
        vtok_path = "/v1/auth/video/token"

        def _fetch_video_token() -> str | None:
            try:
                vtok_resp = _request_with_retry(
                    client,
                    f"{api_base}{vtok_path}?id=0",
                    headers_factory=lambda hop_url: _api_headers_for_url(
                        hop_url,
                        api_origin,
                        resolved_token,
                        "GET",
                        vtok_path,
                        live_web=is_live_yanhe,
                    ),
                    retries=0,
                    timeout_sec=cfg.stage0.request_timeout_sec,
                )
                vtok_json = vtok_resp.json()
                if isinstance(vtok_json, Mapping):
                    vtok_data = vtok_json.get("data")
                    if isinstance(vtok_data, Mapping):
                        return _clean_str(vtok_data.get("token"))
            except Stage0AuthError:
                raise
            except (Stage0Error, ValueError):
                return None
            return None

        video_token: str | None = _fetch_video_token()

        # 3. Fetch session metadata
        if on_progress is not None:
            on_progress({"stage": "fetch", "percent": 2.0, "message": "正在解析课程视频流地址..."})
        sess_path = "/v1/course/session" if is_live_yanhe else f"/v1/course/session/{cleaned_sid}"
        sess_url = (
            f"{api_base}{sess_path}?session_id={cleaned_sid}&with_video=true"
            if is_live_yanhe
            else f"{api_base}{sess_path}"
        )
        sess_resp = _request_with_retry(
            client,
            sess_url,
            headers_factory=lambda hop_url: _api_headers_for_url(
                hop_url, api_origin, resolved_token, "GET", sess_path, live_web=is_live_yanhe
            ),
            retries=cfg.media.download_retries,
            timeout_sec=cfg.stage0.request_timeout_sec,
        )
        try:
            sess_json = sess_resp.json()
        except Exception as exc:
            raise Stage0FetchError(f"Invalid JSON from {sess_path}: {exc}") from exc
        if not isinstance(sess_json, Mapping):
            raise Stage0FetchError(f"Unexpected session payload type: {type(sess_json).__name__}")

        streams = parse_session_payload(sess_json, cleaned_sid)
        if is_live_yanhe and not streams.vga_url and not streams.video_url:
            sess_data = sess_json.get("data")
            raw_vids = sess_data.get("video_ids") if isinstance(sess_data, Mapping) else None
            if isinstance(raw_vids, list):
                vid_path = "/v1/video"
                for raw_vid in raw_vids:
                    if isinstance(raw_vid, (int, str)) and str(raw_vid).strip():
                        vid_str = str(raw_vid).strip()
                        vid_resp = _request_with_retry(
                            client,
                            f"{api_base}{vid_path}?id={vid_str}",
                            headers_factory=lambda hop_url: _api_headers_for_url(
                                hop_url,
                                api_origin,
                                resolved_token,
                                "GET",
                                vid_path,
                                live_web=True,
                            ),
                            retries=cfg.media.download_retries,
                            timeout_sec=cfg.stage0.request_timeout_sec,
                        )
                        vid_json = vid_resp.json()
                        if isinstance(vid_json, Mapping):
                            vid_streams = parse_session_payload(vid_json, cleaned_sid)
                            streams = ParsedSessionStreams(
                                session_id=streams.session_id,
                                course_name=streams.course_name,
                                vga_url=vid_streams.vga_url,
                                video_url=vid_streams.video_url,
                                audio_url=vid_streams.audio_url or streams.audio_url,
                                has_vga=vid_streams.has_vga,
                            )
                            if streams.vga_url or streams.video_url:
                                break

        if not streams.vga_url and not streams.video_url:
            raise Stage0FetchError(
                f"Session {streams.session_id} returned neither vga_url nor video_url."
            )

        if is_live_yanhe and video_token:
            streams = ParsedSessionStreams(
                session_id=streams.session_id,
                course_name=streams.course_name,
                vga_url=_sign_yanhe_video_url(streams.vga_url, video_token)
                if streams.vga_url
                else None,
                video_url=_sign_yanhe_video_url(streams.video_url, video_token)
                if streams.video_url
                else None,
                audio_url=_sign_yanhe_video_url(streams.audio_url, video_token)
                if streams.audio_url
                else None,
                has_vga=streams.has_vga,
            )

        # 4. Download & zero-reencode mux inside isolated staging dir; commit atomically at end
        bins = discover_binaries(cfg)

        with tempfile.TemporaryDirectory(prefix="yanhe_stage0_") as tmp_str:
            tmp_dir = Path(tmp_str)
            media_stage = tmp_dir / "media"
            media_stage.mkdir(parents=True, exist_ok=True)

            use_vga = bool(streams.has_vga and streams.vga_url and cfg.media.prefer_vga)
            if use_vga:
                assert streams.vga_url is not None
                primary_url = streams.vga_url
                has_vga = True
                video_rel = "vga.mp4"
                primary_work = tmp_dir / "vga"
            else:
                primary_url = streams.video_url or streams.vga_url  # type: ignore[assignment]
                assert primary_url is not None
                has_vga = False if streams.video_url else streams.has_vga
                video_rel = "video.mp4"
                primary_work = tmp_dir / "video"

            def _on_hls_progress(done: int, total: int) -> None:
                if on_progress is not None:
                    pct = 2.5 + (done / max(1, total)) * 8.5
                    on_progress(
                        {
                            "stage": "fetch",
                            "percent": round(pct, 1),
                            "message": f"正在并发下载视频分片 ({done}/{total})...",
                        }
                    )

            primary_dl = download_and_rewrite_hls(
                primary_url,
                primary_work,
                client=client,
                media_cfg=cfg.media,
                api_origin=api_origin,
                token=resolved_token,
                refresh_video_token=_fetch_video_token if is_live_yanhe else None,
                on_progress=_on_hls_progress,
                cancel_event=cancel_event,
            )
            check_cancelled(cancel_event)
            if on_progress is not None:
                on_progress({"stage": "fetch", "percent": 12.0, "message": "视频分片下载完成，正在封装 MP4..."})
            p_v_start, p_a_start, p_c_start = probe_hls_start_time(primary_dl.local_m3u8, bins)
            primary_out = media_stage / video_rel
            mux_hls_copy(primary_dl.local_m3u8, primary_out, binaries=bins, allow_network=False)

            primary_probe = probe_media(primary_out, bins)
            primary_v_start = (
                p_v_start
                if p_v_start is not None
                else (
                    p_c_start
                    if p_c_start is not None
                    else (primary_probe.video_start_time or 0.0)
                )
            )

            primary_loudness = (
                detect_audio_loudness(primary_out, bins) if primary_probe.has_audio else None
            )
            primary_audio_ok = (
                primary_probe.has_audio
                and primary_loudness is not None
                and primary_loudness > cfg.media.silence_threshold_db
            )

            audio_source: str
            audio_rel: str | None = None
            audio_offset = 0.0
            fallback_dur = 0.0

            if primary_audio_ok:
                audio_source = "vga" if has_vga else "video"
                a_start = (
                    p_a_start
                    if p_a_start is not None
                    else (
                        p_c_start
                        if p_c_start is not None
                        else (primary_probe.audio_start_time or 0.0)
                    )
                )
                audio_offset = float(a_start - primary_v_start)
            else:
                if streams.audio_url:
                    bt_out = media_stage / "audio.aac"
                    audio_dl_url = streams.audio_url
                    if is_live_yanhe:
                        fresh_vtok = _fetch_video_token() or video_token
                        if fresh_vtok:
                            audio_dl_url = _sign_yanhe_video_url(
                                streams.audio_url, fresh_vtok, insert_path_hash=False
                            )
                    bt_start, bt_dl_dur = _download_audio_asset(
                        audio_dl_url,
                        bt_out,
                        tmp_dir / "audio",
                        client=client,
                        media_cfg=cfg.media,
                        api_origin=api_origin,
                        token=resolved_token,
                        bins=bins,
                    )
                    bt_probe = probe_media(bt_out, bins)
                    bt_loudness = (
                        detect_audio_loudness(bt_out, bins) if bt_probe.has_audio else None
                    )
                    if (
                        bt_probe.has_audio
                        and bt_loudness is not None
                        and bt_loudness > cfg.media.silence_threshold_db
                    ):
                        audio_source = "bluetooth_aac"
                        audio_rel = "audio.aac"
                        effective_bt_start = bt_start if bt_start is not None else 0.0
                        audio_offset = float(effective_bt_start - primary_v_start)
                        fallback_dur = max(bt_probe.duration_sec, bt_dl_dur)
                    else:
                        bt_out.unlink(missing_ok=True)

                if audio_rel is None and has_vga and streams.video_url:
                    cam_dl = download_and_rewrite_hls(
                        streams.video_url,
                        tmp_dir / "cam_audio",
                        client=client,
                        media_cfg=cfg.media,
                        api_origin=api_origin,
                        token=resolved_token,
                        refresh_video_token=_fetch_video_token if is_live_yanhe else None,
                    )
                    _, cam_a_start, cam_c_start = probe_hls_start_time(cam_dl.local_m3u8, bins)
                    cam_tmp = tmp_dir / "cam_audio.mp4"
                    mux_hls_copy(cam_dl.local_m3u8, cam_tmp, binaries=bins, allow_network=False)
                    cam_probe = probe_media(cam_tmp, bins)
                    cam_loudness = (
                        detect_audio_loudness(cam_tmp, bins) if cam_probe.has_audio else None
                    )
                    if (
                        cam_probe.has_audio
                        and cam_loudness is not None
                        and cam_loudness > cfg.media.silence_threshold_db
                    ):
                        cam_audio_out = media_stage / "audio.aac"
                        extract_audio_copy(cam_tmp, cam_audio_out, binaries=bins)
                        audio_source = "video"
                        audio_rel = "audio.aac"
                        effective_cam_start = (
                            cam_a_start
                            if cam_a_start is not None
                            else (
                                cam_c_start
                                if cam_c_start is not None
                                else (cam_probe.audio_start_time or 0.0)
                            )
                        )
                        audio_offset = float(effective_cam_start - primary_v_start)
                        fallback_dur = max(cam_probe.duration_sec, cam_dl.duration_sec)

                if audio_rel is None:
                    audio_source = "vga" if has_vga else "video"
                    audio_offset = 0.0

            duration_sec = primary_probe.duration_sec
            if duration_sec <= 0.0:
                duration_sec = primary_dl.duration_sec
            if duration_sec <= 0.0:
                duration_sec = fallback_dur

            meta = SessionMeta(
                session_id=streams.session_id,
                course_name=streams.course_name,
                duration_sec=duration_sec,
                has_vga=has_vga,
                audio_source=audio_source,  # type: ignore[arg-type]
                audio_vga_offset_sec=audio_offset,
                source_url=primary_url,
                video_path=video_rel,
                audio_path=audio_rel,
            )

            output_dir.mkdir(parents=True, exist_ok=True)
            moved_targets: list[Path] = []
            try:
                final_video = output_dir / video_rel
                shutil.move(str(primary_out), str(final_video))
                moved_targets.append(final_video)
                if audio_rel is not None:
                    final_audio = output_dir / audio_rel
                    shutil.move(str(media_stage / audio_rel), str(final_audio))
                    moved_targets.append(final_audio)
                (output_dir / "session_meta.json").write_text(
                    meta.model_dump_json(indent=2), encoding="utf-8"
                )
                (output_dir / ".media_complete").write_text("ok\n", encoding="utf-8")
            except Exception:
                for target in moved_targets:
                    target.unlink(missing_ok=True)
                raise
            return meta
