"""Visual slide proofreader operations (C08) & note lock preservation (E08)."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import cv2
from PIL import Image

from yanhe_engine.kernel.jsonio import load_json_or
from yanhe_engine.pipeline.exporter import export_slides_pdf

_LOCK_BLOCK_RE = re.compile(
    r"(<!--\s*USER_LOCK_START\s*-->.*?<!--\s*USER_LOCK_END\s*-->)",
    re.DOTALL,
)


def _load_slides_index(session_dir: Path) -> dict[str, Any]:
    idx_file = session_dir / "slides" / "slides_index.json"
    if not idx_file.exists():
        return {"slides": []}
    return load_json_or(idx_file, {"slides": []})


def _save_slides_index(session_dir: Path, data: dict[str, Any]) -> None:
    idx_file = session_dir / "slides" / "slides_index.json"
    idx_file.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    slides_dir = session_dir / "slides"
    if list(slides_dir.glob("slide_*.png")):
        try:
            export_slides_pdf(slides_dir, slides_dir / "slides.pdf")
        except Exception:
            pass


def delete_slide(session_dir: Path, slide_id: str) -> dict[str, Any]:
    data = _load_slides_index(session_dir)
    remaining = []
    for sl in data.get("slides", []):
        if sl.get("slide_id") == slide_id:
            img_path = session_dir / "slides" / str(sl.get("image", ""))
            if img_path.exists():
                img_path.unlink(missing_ok=True)
            continue
        remaining.append(sl)
    data["slides"] = remaining
    _save_slides_index(session_dir, data)
    # Clean up favorite entry for the deleted slide to avoid dead references
    fav_file = session_dir / "slides" / "favorites.json"
    if fav_file.exists():
        favs = load_json_or(fav_file, {})
        if isinstance(favs, dict) and slide_id in favs:
            favs.pop(slide_id, None)
            fav_file.write_text(json.dumps(favs, ensure_ascii=False, indent=2), encoding="utf-8", newline="\n")
    return data


def reorder_slides(session_dir: Path, ordered_ids: list[str]) -> dict[str, Any]:
    data = _load_slides_index(session_dir)
    by_id = {sl["slide_id"]: sl for sl in data.get("slides", [])}
    reordered = [by_id[sid] for sid in ordered_ids if sid in by_id]
    for sl in data.get("slides", []):
        if sl["slide_id"] not in ordered_ids:
            reordered.append(sl)
    data["slides"] = reordered
    _save_slides_index(session_dir, data)
    return data


def capture_manual_slide(session_dir: Path, timestamp_sec: float) -> dict[str, Any]:
    """Capture a single frame at `timestamp_sec` from session video and append to slides (C08)."""
    media_dir = session_dir / "media"
    video = next((p for p in media_dir.glob("*.mp4")), None)
    if video is None:
        raise FileNotFoundError("未找到本课次视频文件，无法手动补截")

    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        raise RuntimeError("无法打开视频文件")
    cap.set(cv2.CAP_PROP_POS_MSEC, max(0.0, timestamp_sec) * 1000.0)
    ok, frame = cap.read()
    cap.release()
    if not ok:
        raise RuntimeError(f"在 {timestamp_sec:.1f}s 处读取帧失败")

    data = _load_slides_index(session_dir)
    slides = data.get("slides", [])
    next_num = len(slides) + 1
    img_name = f"slide_manual_{next_num:03d}.png"
    img_path = session_dir / "slides" / img_name
    Image.fromarray(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)).save(img_path)

    new_entry = {
        "slide_id": f"manual_{next_num:03d}",
        "image": img_name,
        "phash": "",
        "ocr_text": f"[手动补截 @ {timestamp_sec:.1f}s]",
        "segments": [{"start_sec": round(timestamp_sec, 2), "end_sec": round(timestamp_sec + 5.0, 2)}],
    }
    slides.append(new_entry)
    data["slides"] = slides
    _save_slides_index(session_dir, data)
    return new_entry


def merge_notes_preserving_locks(existing_md: str, regenerated_md: str) -> str:
    """Preserve user-locked custom sections when AI regenerates notes (E08)."""
    locks = _LOCK_BLOCK_RE.findall(existing_md)
    if not locks:
        return regenerated_md
    preserved = "\n\n".join(locks)
    return f"{regenerated_md.rstrip()}\n\n---\n\n{preserved}\n"
