"""Local-First storage manager anchored at <app_root>/download (F07 & B07)."""

from __future__ import annotations

import json
import re
import shutil
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from yanhe_engine.kernel.jsonio import JsonReadError, load_json, load_json_or

_INVALID_CHARS_RE = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
_WEEK_SLOT_RE = re.compile(r"第\s*(\d+)\s*周\s*(星期[一二三四五六日天]|周[一二三四五六日天])\s*第\s*(\d+)\s*大节")
_WEEKDAY_MAP = {"一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "日": 7, "天": 7}


def _session_chronological_key(label: str, meta: dict[str, Any] | None = None) -> tuple[int, int, int, int, str]:
    """Natural chronological sort key for sessions (week/weekday/slot -> date -> lecture_no -> name)."""
    source = str((meta or {}).get("time_slot") or label or "").strip()
    m_week = _WEEK_SLOT_RE.search(source)
    if m_week:
        week_num, weekday_str, slot_num = m_week.groups()
        wd = _WEEKDAY_MAP.get(weekday_str[-1], 9)
        return (0, int(week_num), wd, int(slot_num), label)

    m_date = re.search(r"(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})", source)
    if m_date:
        y, mo, d = m_date.groups()
        return (1, int(y), int(mo), int(d), label)

    m_cn_date = re.search(r"(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]", source)
    if m_cn_date:
        mo, d = m_cn_date.groups()
        return (1, 0, int(mo), int(d), label)

    m_lec = re.search(r"第\s*(\d+)\s*[讲课节章]", source)
    if m_lec:
        return (2, int(m_lec.group(1)), 0, 0, label)

    return (3, 0, 0, 0, label)


def sanitize_segment(name: str, fallback: str = "untitled") -> str:
    """Sanitize a path segment for Windows/macOS/Linux filesystems."""
    cleaned = _INVALID_CHARS_RE.sub("_", name).strip(" .")
    return cleaned or fallback


def _read_json_dict(path: Path) -> tuple[dict[str, Any], str]:
    """Read a metadata JSON object without ever raising: returns ``(data, error_note)``.

    A single corrupted ``meta.json`` must never blank out the whole course library page.
    """
    if not path.exists():
        return {}, ""
    try:
        data = load_json(path)
    except (OSError, JsonReadError) as exc:
        reason = exc.reason if isinstance(exc, JsonReadError) else str(exc)
        return {}, f"{path.name} 读取失败：{reason}"
    if not isinstance(data, dict):
        return {}, f"{path.name} 内容不是一份对象（应当以 {{ 开头）"
    return data, ""


def normalize_session_label(raw_label: str | None, *, fallback: str = "未命名课次") -> str:
    """Normalize session folder label to match `第X周 星期X 第X大节` style cleanly."""
    text = re.sub(r"[\s\u3000]+", " ", (raw_label or "")).strip()
    if not text:
        return sanitize_segment(fallback, "未命名课次")

    def _repl(match: re.Match[str]) -> str:
        week_num, weekday, slot_num = match.groups()
        if weekday.startswith("周"):
            weekday = f"星期{weekday[1:]}"
        return f"第{week_num}周 {weekday} 第{slot_num}大节"

    text = _WEEK_SLOT_RE.sub(_repl, text)
    return sanitize_segment(text, fallback)


def build_export_stem(session_dir: Path) -> str:
    """Build a unified, descriptive export filename stem: `课程名_时间槽_主标题`."""
    course_name = session_dir.parent.name
    time_slot = session_dir.name
    primary_title = ""

    meta_file = session_dir / "meta.json"
    if meta_file.exists():
        try:
            meta = load_json(meta_file)
            course_name = str(meta.get("course_name") or course_name).strip()
            time_slot = str(meta.get("time_slot") or time_slot).strip()
            primary_title = str(meta.get("primary_title") or "").strip()
        except Exception:
            pass

    parts: list[str] = []
    for seg in (course_name, time_slot, primary_title):
        clean = sanitize_segment(seg, "")
        if clean and clean not in parts:
            parts.append(clean)

    stem = "_".join(parts) if parts else sanitize_segment(session_dir.name, "session")
    return stem[:110].rstrip(" ._")


@dataclass(frozen=True)
class SessionPaths:
    """Standardized directory layout for a single lecture session."""

    root: Path
    media: Path
    slides: Path
    transcript: Path
    notes: Path
    cache: Path
    meta_file: Path

    def ensure_dirs(self) -> None:
        for folder in (self.root, self.media, self.slides, self.transcript, self.notes, self.cache):
            folder.mkdir(parents=True, exist_ok=True)


class LocalStore:
    """Manages the Local-First `download/` directory tree."""

    def __init__(self, download_root: Path) -> None:
        self.root = download_root.resolve()
        self.config_dir = self.root / "_config"
        self.models_dir = self.root / "_models"
        self.ensure_base_dirs()

    def ensure_base_dirs(self) -> None:
        self.root.mkdir(parents=True, exist_ok=True)
        self.config_dir.mkdir(parents=True, exist_ok=True)
        self.models_dir.mkdir(parents=True, exist_ok=True)

    def load_course_order(self) -> list[str]:
        order_file = self.config_dir / "course_order.json"
        if not order_file.exists():
            return []
        data = load_json_or(order_file, {})
        if not isinstance(data, dict):
            return []
        order = data.get("order", [])
        if not isinstance(order, list):
            return []
        return [str(x) for x in order if isinstance(x, str)]

    def save_course_order(self, order_keys: list[str]) -> None:
        order_file = self.config_dir / "course_order.json"
        order_file.parent.mkdir(parents=True, exist_ok=True)
        order_file.write_text(
            json.dumps({"order": order_keys}, indent=2, ensure_ascii=False),
            encoding="utf-8",
        )

    def course_dir(self, semester: str, course_name: str) -> Path:
        path = self.root / sanitize_segment(semester, "默认学期") / sanitize_segment(course_name, "未命名课程")
        path.mkdir(parents=True, exist_ok=True)
        return path

    def session_paths(
        self,
        semester: str,
        course_name: str,
        session_label: str,
        *,
        create: bool = True,
    ) -> SessionPaths:
        base = self.course_dir(semester, course_name) / sanitize_segment(session_label, "未命名课次")
        paths = SessionPaths(
            root=base,
            media=base / "media",
            slides=base / "slides",
            transcript=base / "transcript",
            notes=base / "notes",
            cache=base / "cache",
            meta_file=base / "meta.json",
        )
        if create:
            paths.ensure_dirs()
        return paths

    def list_courses(self) -> list[dict[str, Any]]:
        """Discover all courses and sessions stored in `download/`."""
        results: list[dict[str, Any]] = []
        if not self.root.exists():
            return results
        for sem_dir in sorted(self.root.iterdir()):
            if not sem_dir.is_dir() or sem_dir.name.startswith("_"):
                continue
            for course_dir in sorted(sem_dir.iterdir()):
                if not course_dir.is_dir():
                    continue
                course_meta_path = course_dir / "course.json"
                course_meta, course_meta_error = _read_json_dict(course_meta_path)
                sessions: list[dict[str, Any]] = []
                for sess_dir in sorted(course_dir.iterdir()):
                    if not sess_dir.is_dir():
                        continue
                    meta, meta_error = _read_json_dict(sess_dir / "meta.json")
                    sessions.append(
                        {
                            "label": sess_dir.name,
                            "path": str(sess_dir),
                            "meta": meta,
                            "meta_error": meta_error,
                            "has_media": any((sess_dir / "media").glob("*.mp4")) if (sess_dir / "media").exists() else False,
                            "has_notes": (sess_dir / "notes" / "notes.md").exists(),
                        }
                    )
                sess_order = course_meta.get("session_order")
                if isinstance(sess_order, list) and sess_order:
                    order_map = {str(name): idx for idx, name in enumerate(sess_order)}
                    sessions.sort(
                        key=lambda s: (
                            order_map.get(s["label"], 10**6),
                            _session_chronological_key(s["label"], s.get("meta")),
                        )
                    )
                else:
                    sessions.sort(key=lambda s: _session_chronological_key(s["label"], s.get("meta")))
                results.append(
                    {
                        "semester": sem_dir.name,
                        "course_name": course_dir.name,
                        "path": str(course_dir),
                        "meta": course_meta,
                        "meta_error": course_meta_error,
                        "sessions": sessions,
                    }
                )
        course_order = self.load_course_order()
        if course_order:
            c_map = {key: idx for idx, key in enumerate(course_order)}
            results.sort(
                key=lambda c: (
                    c_map.get(f"{c['semester']}/{c['course_name']}", 10**6),
                    c["semester"],
                    c["course_name"],
                )
            )
        return results

    def export_archive(self, dest_zip: Path, *, include_media: bool = False) -> Path:
        """Export the Local-First library as a portable zip bundle (F07)."""
        dest_zip.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(dest_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for item in self.root.rglob("*"):
                if not item.is_file():
                    continue
                rel = item.relative_to(self.root)
                if not include_media and "media" in rel.parts:
                    continue
                if "_models" in rel.parts:
                    continue
                zf.write(item, arcname=str(rel))
        return dest_zip

    def import_archive(self, src_zip: Path) -> None:
        """Restore a portable zip bundle into `download/`."""
        with zipfile.ZipFile(src_zip, "r") as zf:
            for member in zf.infolist():
                target = (self.root / member.filename).resolve()
                if not str(target).startswith(str(self.root)):
                    raise ValueError(f"Unsafe archive entry: {member.filename}")
            zf.extractall(self.root)
        self.ensure_base_dirs()

    def disk_usage_bytes(self) -> dict[str, int]:
        """Report disk usage broken down by config, models, and courses."""
        totals = {"config": 0, "models": 0, "courses": 0}
        for item in self.root.rglob("*"):
            if not item.is_file():
                continue
            size = item.stat().st_size
            rel = item.relative_to(self.root)
            top = rel.parts[0] if rel.parts else ""
            if top == "_config":
                totals["config"] += size
            elif top == "_models":
                totals["models"] += size
            else:
                totals["courses"] += size
        totals["total"] = totals["config"] + totals["models"] + totals["courses"]
        return totals

    def clear_session_cache(self, session_dir: Path) -> None:
        cache_dir = session_dir / "cache"
        if cache_dir.exists():
            shutil.rmtree(cache_dir)
            cache_dir.mkdir(parents=True, exist_ok=True)
