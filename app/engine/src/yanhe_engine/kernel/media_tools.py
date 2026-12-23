"""Slide enhancement/merge (C05/C08), global transcript search (D09), and knowledge graph (F04)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from PIL import Image

from yanhe_engine.kernel.jsonio import load_json_or


def enhance_slide_image(session_dir: Path, slide_id: str) -> dict[str, Any]:
    """Enhance blackboard/projector slide contrast using LAB CLAHE + mild unsharp mask (C05)."""
    slides_dir = session_dir / "slides"
    img_path = slides_dir / f"{slide_id}.png"
    if not img_path.exists():
        raise FileNotFoundError(f"Slide not found: {slide_id}")

    raw = cv2.imdecode(np.fromfile(str(img_path), dtype=np.uint8), cv2.IMREAD_COLOR)
    if raw is None:
        raise ValueError("Failed to decode slide image")

    lab = cv2.cvtColor(raw, cv2.COLOR_BGR2LAB)
    l_ch, a_ch, b_ch = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=2.2, tileGridSize=(8, 8))
    l_enh = clahe.apply(l_ch)
    merged = cv2.cvtColor(cv2.merge((l_enh, a_ch, b_ch)), cv2.COLOR_LAB2BGR)

    # Mild sharpening
    kernel = np.array([[0, -0.4, 0], [-0.4, 2.6, -0.4], [0, -0.4, 0]], dtype=np.float32)
    sharpened = cv2.filter2D(merged, -1, kernel)
    ok, buf = cv2.imencode(".png", sharpened)
    if ok:
        buf.tofile(str(img_path))
    return {"status": "enhanced", "slide_id": slide_id}


def merge_two_slides(session_dir: Path, slide_id_a: str, slide_id_b: str) -> dict[str, Any]:
    """Vertically merge two slides into slide_id_a and remove slide_id_b from slides_index.json (C08)."""
    slides_dir = session_dir / "slides"
    p_a = slides_dir / f"{slide_id_a}.png"
    p_b = slides_dir / f"{slide_id_b}.png"
    if not p_a.exists() or not p_b.exists():
        raise FileNotFoundError("One or both slides do not exist")

    with Image.open(p_a) as im_a, Image.open(p_b) as im_b:
        a = im_a.convert("RGB")
        b = im_b.convert("RGB")
        target_w = max(a.width, b.width)
        if a.width != target_w:
            a = a.resize((target_w, int(a.height * target_w / a.width)), Image.Resampling.LANCZOS)
        if b.width != target_w:
            b = b.resize((target_w, int(b.height * target_w / b.width)), Image.Resampling.LANCZOS)
        combined = Image.new("RGB", (target_w, a.height + b.height + 8), (255, 255, 255))
        combined.paste(a, (0, 0))
        combined.paste(b, (0, a.height + 8))
        combined.save(p_a, "PNG")

    p_b.unlink(missing_ok=True)
    idx_file = slides_dir / "slides_index.json"
    if idx_file.exists():
        try:
            data = load_json_or(idx_file, {})
            if isinstance(data, dict):
                slides = data.get("slides", [])
                data["slides"] = [s for s in slides if s.get("slide_id") != slide_id_b]
                idx_file.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass
    return {"status": "merged", "kept": slide_id_a, "removed": slide_id_b}


def global_transcript_search(root: Path, query: str, limit: int = 40) -> list[dict[str, Any]]:
    """Search across all sessions' transcripts, slide OCR, and notes and return timestamped hits (D09)."""
    q = (query or "").strip().lower()
    if not q:
        return []
    hits: list[dict[str, Any]] = []
    seen_sessions_sources: set[tuple[str, str, str]] = set()

    def _add_hit(course_name: str, session_name: str, session_dir: Path, start_sec: float, text: str, source: str) -> bool:
        key = (str(session_dir), source, text[:40])
        if key in seen_sessions_sources:
            return False
        seen_sessions_sources.add(key)
        hits.append(
            {
                "course_name": course_name,
                "session_name": session_name,
                "session_dir": str(session_dir),
                "start_sec": start_sec,
                "text": text,
                "source": source,
            }
        )
        return len(hits) >= limit

    for t_file in root.rglob("transcript_cleaned.json"):
        if any(part in t_file.parts for part in ("_backups", "_models", "_runtime", "_config", "_exam_prep")):
            continue
        session_dir = t_file.parent.parent
        course_name = session_dir.parent.name
        session_name = session_dir.name
        try:
            segs = json.loads(t_file.read_text(encoding="utf-8"))
            for seg in segs:
                txt = str(seg.get("text", ""))
                if q in txt.lower():
                    if _add_hit(
                        course_name,
                        session_name,
                        session_dir,
                        float(seg.get("start", seg.get("start_sec", 0.0))),
                        txt,
                        "语音",
                    ):
                        return hits
        except Exception:
            continue

    for ocr_file in root.rglob("slides_ocr.md"):
        if any(part in ocr_file.parts for part in ("_backups", "_models", "_runtime", "_config", "_exam_prep")):
            continue
        session_dir = ocr_file.parent.parent
        course_name = session_dir.parent.name
        session_name = session_dir.name
        try:
            for block in ocr_file.read_text(encoding="utf-8").split("## "):
                if q in block.lower():
                    first_line = block.splitlines()[0].strip() if block.splitlines() else ""
                    sec = 0.0
                    import re as _re
                    m = _re.search(r"\((\d+(?:\.\d+)?)s\)", first_line)
                    if m:
                        sec = float(m.group(1))
                    snippet = " ".join(block.splitlines()[1:]).strip()[:180] or first_line
                    if _add_hit(course_name, session_name, session_dir, sec, snippet, "PPT"):
                        return hits
                    break
        except Exception:
            continue

    for note_file in root.rglob("notes.md"):
        if any(part in note_file.parts for part in ("_backups", "_models", "_runtime", "_config", "_exam_prep")):
            continue
        session_dir = note_file.parent.parent
        course_name = session_dir.parent.name
        session_name = session_dir.name
        try:
            for line in note_file.read_text(encoding="utf-8").splitlines():
                clean = line.strip()
                if clean and q in clean.lower():
                    if _add_hit(course_name, session_name, session_dir, 0.0, clean[:180], "笔记"):
                        return hits
                    break
        except Exception:
            continue

    return hits


def get_search_presets(root: Path, limit: int = 18) -> dict[str, Any]:
    """Build preset search terms and course labels from the local archived library."""
    term_counts: dict[str, int] = {}
    courses: list[str] = []
    if not root.exists():
        return {"terms": [], "courses": []}

    for sem_dir in sorted(root.iterdir()):
        if not sem_dir.is_dir() or sem_dir.name.startswith("_"):
            continue
        for c_dir in sorted(sem_dir.iterdir()):
            if c_dir.is_dir() and c_dir.name not in courses:
                courses.append(c_dir.name)

    for hw_file in root.rglob("hotwords.txt"):
        if any(part in hw_file.parts for part in ("_backups", "_models", "_runtime", "_config", "_exam_prep")):
            continue
        try:
            for raw in hw_file.read_text(encoding="utf-8").splitlines():
                term = raw.strip()
                if 2 <= len(term) <= 18:
                    term_counts[term] = term_counts.get(term, 0) + 1
        except Exception:
            continue

    ranked_terms = [
        t for t, _cnt in sorted(term_counts.items(), key=lambda kv: (-kv[1], len(kv[0]), kv[0]))
    ][:limit]
    return {"terms": ranked_terms, "courses": courses[:10]}


def build_knowledge_graph(root: Path) -> dict[str, Any]:
    """Build a lightweight cross-course concept & course knowledge graph (F04)."""
    nodes: dict[str, dict[str, Any]] = {}
    edges: list[dict[str, str]] = []

    for meta_file in root.rglob("meta.json"):
        if any(part in meta_file.parts for part in ("_backups", "_models", "_runtime", "_config", "_exam_prep")):
            continue
        session_dir = meta_file.parent
        course_name = session_dir.parent.name
        c_id = f"course:{course_name}"
        if c_id not in nodes:
            nodes[c_id] = {"id": c_id, "label": course_name, "type": "course", "weight": 2}
        else:
            nodes[c_id]["weight"] += 1

        idx_file = session_dir / "slides" / "slides_index.json"
        if idx_file.exists():
            try:
                data = load_json_or(idx_file, {})
                for hw in ((data.get("hotwords") if isinstance(data, dict) else None) or [])[:8]:
                    term = str(hw).strip()
                    if len(term) < 2:
                        continue
                    t_id = f"term:{term}"
                    if t_id not in nodes:
                        nodes[t_id] = {"id": t_id, "label": term, "type": "term", "weight": 1}
                    else:
                        nodes[t_id]["weight"] += 1
                    edges.append({"source": c_id, "target": t_id})
            except Exception:
                pass

    return {"nodes": list(nodes.values())[:60], "edges": edges[:120]}
