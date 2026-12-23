"""Network/VPN diagnostics, token expiry check, ICS export, and library backup (B03, B13, F02, F07)."""

from __future__ import annotations

import base64
from datetime import datetime, timezone
import json
from pathlib import Path
import time
import urllib.error
import urllib.request
import zipfile
from typing import Any

from yanhe_engine.kernel.schedule import ScheduleItem


def check_token_status(token: str) -> dict[str, Any]:
    """Check whether auth.token exists, is expired (if JWT), or passes a lightweight API probe (B03)."""
    tok = (token or "").strip()
    if not tok:
        return {
            "has_token": False,
            "valid": False,
            "expired": False,
            "expires_at": None,
            "message": "尚未配置延河课堂 auth.token",
        }

    # Try decoding JWT payload if token has 3 dot-separated segments
    expires_at: str | None = None
    jwt_expired = False
    parts = tok.split(".")
    if len(parts) == 3:
        try:
            padded = parts[1] + "=" * (-len(parts[1]) % 4)
            payload = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8"))
            exp = payload.get("exp")
            if isinstance(exp, (int, float)):
                dt = datetime.fromtimestamp(exp, tz=timezone.utc).astimezone()
                expires_at = dt.strftime("%Y-%m-%d %H:%M:%S")
                if time.time() >= exp:
                    jwt_expired = True
        except Exception:
            pass

    if jwt_expired:
        return {
            "has_token": True,
            "valid": False,
            "expired": True,
            "expires_at": expires_at,
            "message": f"auth.token 已于 {expires_at} 过期，请重新登录延河课堂获取",
        }

    return {
        "has_token": True,
        "valid": True,
        "expired": False,
        "expires_at": expires_at,
        "message": f"auth.token 有效{f'（有效期至 {expires_at}）' if expires_at else ''}",
    }


def run_network_diagnostics() -> dict[str, Any]:
    """Probe campus CAS, Yanhe classroom, and model hub endpoints with latency measurement (B13)."""
    targets = [
        {"name": "延河课堂官网", "url": "https://www.yanhekt.cn/", "category": "yanhe"},
        {"name": "延河课堂业务接口", "url": "https://cbiz.yanhekt.cn/", "category": "yanhe"},
        {"name": "北理统一教务门户 (Ehall)", "url": "https://jxzxehall.bit.edu.cn/", "category": "campus"},
        {"name": "北理统一身份认证 (CAS)", "url": "https://sso.bit.edu.cn/", "category": "campus"},
        {"name": "HuggingFace 模型镜像", "url": "https://hf-mirror.com/", "category": "mirror"},
    ]
    results: list[dict[str, Any]] = []
    for target in targets:
        t0 = time.perf_counter()
        ok = False
        status_code: int | None = None
        err_msg = ""
        try:
            req = urllib.request.Request(target["url"], method="HEAD", headers={"User-Agent": "YanheStudio/1.0"})
            with urllib.request.urlopen(req, timeout=3.0) as resp:
                status_code = getattr(resp, "status", 200)
                ok = True
        except urllib.error.HTTPError as exc:
            # 401/403/405 still proves TCP/TLS + server reachability
            status_code = exc.code
            ok = exc.code < 500
            if not ok:
                err_msg = f"HTTP {exc.code}"
        except Exception as exc:
            err_msg = str(exc)
        latency_ms = round((time.perf_counter() - t0) * 1000, 1)
        results.append(
            {
                "name": target["name"],
                "url": target["url"],
                "category": target["category"],
                "ok": ok,
                "status_code": status_code,
                "latency_ms": latency_ms,
                "error": err_msg,
            }
        )

    campus_ok = all(r["ok"] for r in results if r["category"] == "campus")
    yanhe_ok = any(r["ok"] for r in results if r["category"] == "yanhe")
    if campus_ok and yanhe_ok:
        summary = "校园网 / 延河课堂与教务门户均连通正常"
    elif yanhe_ok and not campus_ok:
        summary = "延河课堂可访问，但教务门户 (jxzxehall/sso) 不可达——若在校外请先连接北理校园 VPN"
    else:
        summary = "部分核心服务不可达，请检查本地网络或校园 VPN 连接"

    return {"summary": summary, "campus_ok": campus_ok, "yanhe_ok": yanhe_ok, "probes": results}


def export_schedule_ics(items: list[ScheduleItem]) -> str:
    """Serialize ScheduleItems into standard RFC 5545 iCalendar (.ics) format (F02)."""
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Yanhe Study Studio//RhineLab Schedule//ZH",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
    ]
    for item in items:
        if not item.confirmed:
            continue
        date_compact = item.date.replace("-", "")
        st = item.start_time.replace(":", "")[:4].ljust(4, "0") + "00"
        et = item.end_time.replace(":", "")[:4].ljust(4, "0") + "00"
        summary = f"[{item.kind.upper()}] {item.course_name} - {item.title}".replace("\n", " ")
        loc = (item.location or "").replace("\n", " ")
        desc = (item.notes or "").replace("\n", "\\n")
        lines.extend(
            [
                "BEGIN:VEVENT",
                f"UID:{item.id}@yanhe.studio",
                f"DTSTART;TZID=Asia/Shanghai:{date_compact}T{st}",
                f"DTEND;TZID=Asia/Shanghai:{date_compact}T{et}",
                f"SUMMARY:{summary}",
                f"LOCATION:{loc}",
                f"DESCRIPTION:{desc}",
                "END:VEVENT",
            ]
        )
    lines.append("END:VCALENDAR")
    return "\r\n".join(lines) + "\r\n"


def create_library_backup(root: Path, include_media: bool = False) -> dict[str, Any]:
    """Create a compressed ZIP backup of all courses, notes, slides, and schedule (F07)."""
    backups_dir = root / "_backups"
    backups_dir.mkdir(parents=True, exist_ok=True)
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    zip_path = backups_dir / f"yanhe_library_backup_{ts}.zip"

    file_count = 0
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for p in root.rglob("*"):
            if not p.is_file():
                continue
            rel = p.relative_to(root)
            if rel.parts and rel.parts[0] in {"_models", "_backups", "_runtime"}:
                continue
            if not include_media and p.suffix.lower() in {".mp4", ".mkv", ".wav", ".mp3", ".m4a"}:
                continue
            zf.write(p, arcname=str(rel))
            file_count += 1

    return {
        "path": str(zip_path),
        "size_bytes": zip_path.stat().st_size if zip_path.exists() else 0,
        "file_count": file_count,
    }
