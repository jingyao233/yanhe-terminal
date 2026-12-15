"""Parse user-uploaded local transcript files (.txt, .srt, .json) to skip redundant ASR."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from yanhe_engine.kernel.jsonio import load_json, read_text_flexible

_SRT_TIME_RE = re.compile(
    r"(\d{2}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})[,.](\d{3})"
)


def _hms_to_sec(h: str, m: str, s: str, ms: str) -> float:
    return int(h) * 3600 + int(m) * 60 + int(s) + int(ms) / 1000.0


def load_local_transcript(file_path: Path) -> list[dict[str, Any]]:
    """Load .json, .srt, or .txt transcript into standardized segment dicts."""
    if not file_path.exists():
        raise FileNotFoundError(f"逐字稿文件不存在: {file_path}")

    suffix = file_path.suffix.lower()
    if suffix == ".json":
        data = load_json(file_path)
        items = data if isinstance(data, list) else data.get("segments", [])
        out: list[dict[str, Any]] = []
        for idx, item in enumerate(items):
            if isinstance(item, dict):
                out.append(
                    {
                        "start": float(item.get("start", item.get("start_sec", idx * 10.0))),
                        "end": float(item.get("end", item.get("end_sec", (idx + 1) * 10.0))),
                        "text": str(item.get("text", "")).strip(),
                    }
                )
        return [s for s in out if s["text"]]

    raw_text = read_text_flexible(file_path)

    if suffix == ".srt":
        blocks = re.split(r"\r?\n\s*\r?\n", raw_text.strip())
        out = []
        for blk in blocks:
            lines = [ln.strip() for ln in blk.splitlines() if ln.strip()]
            if len(lines) < 2:
                continue
            time_line = next((ln for ln in lines if "-->" in ln), None)
            if not time_line:
                continue
            m = _SRT_TIME_RE.search(time_line)
            if not m:
                continue
            start_s = _hms_to_sec(m.group(1), m.group(2), m.group(3), m.group(4))
            end_s = _hms_to_sec(m.group(5), m.group(6), m.group(7), m.group(8))
            text_lines = [ln for ln in lines if ln != time_line and not ln.isdigit()]
            txt = " ".join(text_lines).strip()
            if txt:
                out.append({"start": round(start_s, 2), "end": round(end_s, 2), "text": txt})
        return out

    # Plain .txt fallback: split by non-empty lines
    out = []
    for idx, line in enumerate(raw_text.splitlines()):
        txt = line.strip()
        if txt:
            out.append({"start": float(idx * 10), "end": float((idx + 1) * 10), "text": txt})
    return out
