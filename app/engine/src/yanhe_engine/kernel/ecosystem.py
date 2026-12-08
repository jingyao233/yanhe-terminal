"""Multi-platform URL adapter & Obsidian/Notion/Yuque ecosystem exporter (B14, F01, F02)."""

from __future__ import annotations

from pathlib import Path
import re
from typing import Any, Literal

from yanhe_engine.kernel.storage import build_export_stem


def detect_platform_url(raw_input: str) -> dict[str, Any]:
    """Identify supported Chinese university course platforms from URL or ID (B14)."""
    text = (raw_input or "").strip()
    if not text:
        return {"platform": "unknown", "label": "未识别", "supported_auto_fetch": False, "id": ""}

    if text.isdigit() or "yanhekt.cn" in text:
        m = re.search(r"(?:session/|course/)?(\d{4,})", text)
        return {
            "platform": "yanhe",
            "label": "延河课堂 (BIT)",
            "supported_auto_fetch": True,
            "id": m.group(1) if m else text,
        }
    if "yuketang.cn" in text:
        return {"platform": "yuketang", "label": "雨课堂", "supported_auto_fetch": False, "id": text}
    if "xuetangx.com" in text:
        return {"platform": "xuetangx", "label": "学堂在线", "supported_auto_fetch": False, "id": text}
    if "icourse163.org" in text:
        return {"platform": "mooc", "label": "中国大学 MOOC", "supported_auto_fetch": False, "id": text}
    if "zhihuishu.com" in text:
        return {"platform": "zhihuishu", "label": "智慧树", "supported_auto_fetch": False, "id": text}
    return {"platform": "local", "label": "通用直链 / 本地媒体", "supported_auto_fetch": False, "id": text}


def export_note_ecosystem(
    session_dir: Path,
    target_fmt: Literal["obsidian", "notion", "yuque"],
    notes_md: str,
) -> Path:
    """Format session notes with Obsidian YAML frontmatter, Notion callouts, or Yuque clean Markdown."""
    course_name = session_dir.parent.name
    session_name = session_dir.name
    body = (notes_md or "").strip()
    if not body:
        notes_file = session_dir / "notes" / "notes.md"
        if notes_file.exists():
            body = notes_file.read_text(encoding="utf-8")

    stem = build_export_stem(session_dir)
    if target_fmt == "obsidian":
        out = (
            f"---\n"
            f"title: \"{course_name} - {session_name}\"\n"
            f"course: \"[[{course_name}]]\"\n"
            f"tags:\n  - 延河课堂\n  - {course_name}\n"
            f"---\n\n"
            f"{body}\n"
        )
        filename = f"{stem}_Obsidian.md"
    elif target_fmt == "notion":
        out = f"# {course_name} · {session_name}\n\n> [!info] 来源：延河课堂学习工作台\n\n{body}\n"
        filename = f"{stem}_Notion.md"
    else:
        out = f"# {course_name} - {session_name}\n\n{body}\n"
        filename = f"{stem}_语雀.md"

    exports_dir = session_dir / "exports"
    exports_dir.mkdir(parents=True, exist_ok=True)
    out_path = exports_dir / filename
    out_path.write_text(out, encoding="utf-8")
    return out_path
