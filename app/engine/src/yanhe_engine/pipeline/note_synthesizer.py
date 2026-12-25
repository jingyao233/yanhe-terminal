"""Local structured note synthesis and slide/course context helpers."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from yanhe_engine.kernel.jsonio import load_json_or
from yanhe_engine.kernel.storage import SessionPaths
from yanhe_engine.pipeline.ppt_filter import clean_ppt_ocr_text, extract_slide_terms


def find_models_dir(session_root: Path) -> Path | None:
    """Locate the shared ``download/_models`` directory for a session (nearest ancestor wins)."""
    for parent in session_root.parents:
        candidate = parent / "_models"
        if candidate.is_dir():
            return candidate
    return None


def resolve_course_name(session_root: Path) -> str:
    """Course name used in prompts/AI stages: meta.json first, else the course folder name."""
    meta = session_root / "meta.json"
    if meta.exists():
        try:
            name = str(load_json_or(meta, {}).get("course_name", "")).strip()
            if name:
                return name
        except Exception:
            pass
    return session_root.parent.name


def build_slide_context(slides_index_path: Path, *, max_blocks: int = 400) -> list[dict[str, Any]]:
    """Slide OCR blocks with exact on-screen time windows and per-slide terms."""
    if not slides_index_path.exists():
        return []
    try:
        data = load_json_or(slides_index_path, {})
    except Exception:
        return []

    blocks: list[dict[str, Any]] = []
    for slide in data.get("slides", [])[:max_blocks]:
        segs = slide.get("segments") or []
        raw_text = str(slide.get("ocr_text", "")).strip()
        if not segs or not raw_text:
            continue
        windows: list[tuple[float, float]] = []
        for seg in segs:
            try:
                w_start = float(seg.get("start_sec", 0.0))
                w_end = max(w_start, float(seg.get("end_sec", w_start)))
                windows.append((w_start, w_end))
            except (TypeError, ValueError, AttributeError):
                continue
        if not windows:
            continue
        start = min(w[0] for w in windows)
        end = max(w[1] for w in windows)
        text = clean_ppt_ocr_text(raw_text)
        if text.strip():
            blocks.append(
                {
                    "slide_id": str(slide.get("slide_id", "")),
                    "start": start,
                    "end": end,
                    "windows": windows,
                    "text": text[:400],
                    "terms": extract_slide_terms(text),
                }
            )
    return blocks


_NOISE_TERM_SUBSTRS = ("抖音号", "抖音", "快手号", "小红书", "微信公众号", "扫码关注", "bilibili", "B站")


def _is_noisy_ocr_line(line: str) -> bool:
    s = line.strip()
    if len(s) <= 1:
        return True
    if any(tok in s for tok in _NOISE_TERM_SUBSTRS):
        return True
    # Pure punctuation / symbols or garbage short strings like ") 15xPvr1n"
    alnum = sum(1 for ch in s if ch.isalnum())
    if alnum == 0:
        return True
    return False


def generate_structured_notes(
    *,
    session_paths: SessionPaths,
    slides_index_path: Path,
    cleaned_segments: list[dict[str, Any]],
    hotwords: list[str],
) -> None:
    """Assemble WeChat-IME-style bulleted Markdown notes locally with [MM:SS] & [PPT_X] anchors."""
    slides_data = (
        load_json_or(slides_index_path, {"slides": []})
        if slides_index_path.exists()
        else {"slides": []}
    )
    lines: list[str] = [
        f"# {session_paths.root.parent.name} — {session_paths.root.name}",
        "",
    ]
    clean_hotwords = [h for h in hotwords if not _is_noisy_ocr_line(h)]
    if clean_hotwords:
        lines.append(f"**核心术语**：{' / '.join(clean_hotwords[:15])}")
        lines.append("")

    used_seg_indices: set[int] = set()
    for slide_idx, sl in enumerate(slides_data.get("slides", []), start=1):
        segs = sl.get("segments", [])
        start_s = int(segs[0]["start_sec"]) if segs else 0
        mm, ss = divmod(start_s, 60)
        ppt_tag = f"[PPT_{slide_idx}]"
        lines.append(f"## {sl['slide_id'].upper()} `[{mm:02d}:{ss:02d}]` `{ppt_tag}`")
        ocr_text = clean_ppt_ocr_text(str(sl.get("ocr_text", "")))
        if ocr_text:
            kept_ocr = [ln.strip() for ln in ocr_text.splitlines() if not _is_noisy_ocr_line(ln)][:10]
            if kept_ocr:
                lines.append("**课件要点**：")
                for oline in kept_ocr:
                    lines.append(f"- **{oline}**")
                lines.append("")

        matched_lines: list[str] = []
        for seg_i, sp in enumerate(cleaned_segments):
            sp_t = float(sp.get("start", sp.get("start_sec", 0.0)))
            if any(float(w["start_sec"]) - 2.0 <= sp_t <= float(w["end_sec"]) + 2.0 for w in segs):
                used_seg_indices.add(seg_i)
                txt = str(sp.get("text", "")).strip()
                if txt:
                    smm, sss = divmod(max(0, int(sp_t)), 60)
                    matched_lines.append(f"- {txt} `[{smm:02d}:{sss:02d}]` `{ppt_tag}`")
        if matched_lines:
            lines.append("**课堂讲解要点**：")
            lines.extend(matched_lines)
            lines.append("")

    uncovered_lines: list[str] = []
    for seg_i, sp in enumerate(cleaned_segments):
        if seg_i in used_seg_indices:
            continue
        sp_t = float(sp.get("start", sp.get("start_sec", 0.0)))
        txt = str(sp.get("text", "")).strip()
        if txt:
            smm, sss = divmod(max(0, int(sp_t)), 60)
            uncovered_lines.append(f"- {txt} `[{smm:02d}:{sss:02d}]`")
    if uncovered_lines:
        lines.append("## 课堂补充讲解")
        lines.extend(uncovered_lines)
        lines.append("")

    (session_paths.notes / "notes.md").write_text("\n".join(lines), encoding="utf-8")
