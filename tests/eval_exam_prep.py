"""Evaluate exam-prep compact notes across subject styles.

This script is a developer tool, not part of the app runtime. It:
1. Generates compact notes from the source-side sessions using the real
   `UnifiedModelHub.synthesize_compact_notes` path.
2. Computes deterministic quality metrics against the original notes.
3. Can optionally sync generated compact notes to the source-side session and/or
   the installed client's data directory, keeping timestamped backups.

Usage:
  python tests/eval_exam_prep.py --only math11
  python tests/eval_exam_prep.py --all
  python tests/eval_exam_prep.py --labels ai10 mech15 --all
  python tests/eval_exam_prep.py --sync-targets both
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import sys
import time
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
SRC_BASE = ROOT / "app" / "download" / "2026-2027-1"
CLIENT_BASE = Path(os.environ.get("APPDATA", "")) / "yanhe-terminal" / "download" / "2026-2027-1"
DEFAULT_OUT = ROOT / "tests" / "eval_exam_prep_20261218"

# Make the engine importable without installing the package.
sys.path.insert(0, str(ROOT / "app" / "engine" / "src"))

from yanhe_engine.kernel.exam_prep import _read_syllabus  # noqa: E402
from yanhe_engine.kernel.jsonio import load_json_or, read_text_flexible  # noqa: E402
from yanhe_engine.kernel.runtime import ctx  # noqa: E402
from yanhe_engine.pipeline.model_hub import UnifiedModelHub  # noqa: E402
from yanhe_engine.pipeline.note_chunks import (  # noqa: E402
    _NOISE_TITLE_RE,
    extract_compact_skeleton,
    find_missing_skeleton_topics,
)

# Labels match the six subject recipes detected by
# UnifiedModelHub._detect_subject_style. `expected_style` is the style the
# course content should ideally get; the report flags auto-detection mismatch.
SESSIONS: dict[str, dict[str, str]] = {
    "ai10": {
        "course": "人工智能与计算科学A",
        "session": "第10周 星期五 第2大节",
        "expected_style": "logic",
    },
    "mech15": {
        "course": "机械工程基础I",
        "session": "第15周 星期三 第4大节",
        "expected_style": "engineering",
    },
    "bio15": {
        "course": "生命科学基础A",
        "session": "第15周 星期二 第2大节",
        "expected_style": "science",
    },
    "law10": {
        "course": "宪法法律",
        "session": "第10周 星期二 第4大节",
        "expected_style": "humanities",
    },
    "math11": {
        "course": "数学分析I",
        "session": "第11周 星期五 第1大节",
        "expected_style": "math",
    },
    # NOTE: 2026-12-18 用户明确"专业导论"不用笔记，已从评测/复跑范围移除。
    # 曾用于 general 风格对照；历史产物仍保留在 tests/eval_exam_prep_20261218/ 中。
}

TAG_KEYS = ("[大纲重点]", "[概念辨析]", "[计算必考]", "[原理推导]", "[案例分析]", "[必知信息]")
META_LEAK_KEYS = ("对应大纲", "考纲要求", "本段小结", "综上所述", "值得注意的是", "需要指出的是")


def _write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="\n") as fh:
        fh.write(text)


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _build_hub() -> UnifiedModelHub:
    cfg = ctx.config_mgr.load_global()
    return UnifiedModelHub(cfg.llm, ctx.secret_store.get_llm_api_key())


def _strip_fenced(md: str) -> str:
    return re.sub(r"```[\s\S]*?```", "", md or "")


def _strip_code_math(md: str) -> str:
    parts = re.split(r"(```[\s\S]*?```|`[^`\n]+`|\$\$[\s\S]*?\$\$|\$[^$\n]+\$)", md or "")
    return "".join(parts[0::2])


def _duplicates(items: list[str]) -> list[str]:
    seen: set[str] = set()
    dups: list[str] = []
    for item in items:
        key = re.sub(r"\s+", "", item).lower()
        if key in seen and item not in dups:
            dups.append(item)
        seen.add(key)
    return dups


def analyze(
    *,
    label: str,
    course: str,
    session: str,
    expected_style: str,
    source_md: str,
    compact_md: str,
    generated_style: str,
    elapsed_sec: float,
    api_usage: dict[str, Any],
    source_session_dir: Path,
) -> dict[str, Any]:
    source_eff = UnifiedModelHub.count_effective_chars(source_md)
    compact_eff = UnifiedModelHub.count_effective_chars(compact_md)
    sections = extract_compact_skeleton(source_md)
    missing = find_missing_skeleton_topics(sections, compact_md, min_body_chars=300)

    no_code = _strip_fenced(compact_md)
    visible = _strip_code_math(compact_md)
    h2_titles = [t.strip() for t in re.findall(r"(?m)^##\s+(.+?)\s*$", no_code)]
    h3_titles = [t.strip() for t in re.findall(r"(?m)^###\s+(.+?)\s*$", no_code)]
    h2_nums = []
    for title in h2_titles:
        m = re.match(r"(\d+)\.", title)
        if m:
            h2_nums.append(int(m.group(1)))

    sec2_match = re.search(r"(?ms)^##\s+2\..*?(?=^##\s+|\Z)", no_code)
    sec2_md = sec2_match.group(0) if sec2_match else ""
    sec2_eff = UnifiedModelHub.count_effective_chars(sec2_md)
    sec2_sub_count = len(re.findall(r"(?m)^###\s+2\.\d+", no_code))

    quiz_q = re.findall(r"(?m)^\s*\d+[.、]\s*\*\*Q\d+[：:]", no_code)
    quiz_multi = len(re.findall(r"\*\*Q\d+[：:]", no_code))
    answer_count = len(re.findall(r"参考答案", no_code))

    tags = {key: visible.count(key) for key in TAG_KEYS}
    meta_leaks = {key: visible.count(key) for key in META_LEAK_KEYS if visible.count(key)}
    timestamps = re.findall(r"\[\d{1,3}:\d{2}(?::\d{2})?\]", compact_md)
    ppt_anchors = re.findall(r"\[PPT_[\d\-–~—]+\]", compact_md)

    noise_sections = [s["title"] for s in sections if _NOISE_TITLE_RE.search(str(s.get("title") or ""))]
    style_needs_sec3 = generated_style in {"math", "engineering", "logic"}
    expected_sections = [1, 2, 4, 5, 6] + ([3] if style_needs_sec3 else [])
    missing_required_sections = [n for n in expected_sections if n not in h2_nums]

    fence_count = compact_md.count("```")
    client_notes = CLIENT_BASE / course / session / "notes" / "notes.md"
    source_notes = source_session_dir / "notes" / "notes.md"
    client_notes_same = (
        client_notes.exists()
        and source_notes.exists()
        and _sha256(client_notes) == _sha256(source_notes)
    )
    client_compact = CLIENT_BASE / course / session / "notes" / "notes_compact.md"
    source_compact = source_session_dir / "notes" / "notes_compact.md"

    return {
        "label": label,
        "course": course,
        "session": session,
        "expected_style": expected_style,
        "generated_style": generated_style,
        "style_expected_match": generated_style == expected_style,
        "source_effective_chars": source_eff,
        "compact_effective_chars": compact_eff,
        "compression_ratio": round(compact_eff / source_eff, 4) if source_eff else None,
        "source_compact_effective_chars": (
            UnifiedModelHub.count_effective_chars(read_text_flexible(source_compact))
            if source_compact.exists()
            else 0
        ),
        "client_compact_exists": client_compact.exists(),
        "client_notes_same_as_source": client_notes_same,
        "source_section_count": len(sections),
        "source_section_titles": [s["title"] for s in sections],
        "noise_section_titles": noise_sections,
        "missing_topic_count": len(missing),
        "missing_topics": [
            {"title": s["title"], "chars": int(s.get("chars") or 0)} for s in missing
        ],
        "h2_numbers": h2_nums,
        "h2_titles": h2_titles,
        "h3_count": len(h3_titles),
        "sec2_effective_chars": sec2_eff,
        "sec2_ratio_to_source": round(sec2_eff / source_eff, 4) if source_eff else None,
        "sec2_subsection_count": sec2_sub_count,
        "missing_required_sections": missing_required_sections,
        "has_sec3": 3 in h2_nums,
        "duplicate_h2_titles": _duplicates(h2_titles),
        "duplicate_h3_titles": _duplicates(h3_titles),
        "quiz_question_count": len(quiz_q),
        "quiz_question_marker_count": quiz_multi,
        "quiz_answer_count": answer_count,
        "tags": tags,
        "meta_leaks": meta_leaks,
        "escaped_asterisk_count": visible.count("\\*"),
        "timestamp_anchor_count": len(timestamps),
        "ppt_anchor_count": len(ppt_anchors),
        "code_fence_count": fence_count,
        "code_fences_balanced": fence_count % 2 == 0,
        "h5_block_count": len(re.findall(r"```h5\b", compact_md, flags=re.IGNORECASE)),
        "mermaid_block_count": len(re.findall(r"```mermaid\b", compact_md, flags=re.IGNORECASE)),
        "tail": compact_md.strip()[-200:],
        "elapsed_sec": elapsed_sec,
        "api_usage": api_usage,
    }


def generate_one(label: str, spec: dict[str, str], out_dir: Path, density: str) -> dict[str, Any]:
    course = spec["course"]
    session = spec["session"]
    session_dir = SRC_BASE / course / session
    notes_file = session_dir / "notes" / "notes.md"
    if not notes_file.exists():
        raise FileNotFoundError(f"缺少原笔记：{notes_file}")
    meta = load_json_or(session_dir / "meta.json", {})
    if not isinstance(meta, dict):
        meta = {}
    source_md = read_text_flexible(notes_file)
    course_name = str(meta.get("course_name") or course)
    session_label = str(meta.get("primary_title") or session)
    syllabus_text = _read_syllabus(session_dir.parent)
    hub = _build_hub()
    if not hub.is_ready:
        raise RuntimeError("未配置大模型 API Key，无法生成精编")

    print(
        f"[gen] {label} start: style_expect={spec['expected_style']} "
        f"source_eff={UnifiedModelHub.count_effective_chars(source_md)}",
        flush=True,
    )
    t0 = time.perf_counter()
    result = hub.synthesize_compact_notes(
        course_name=course_name,
        session_label=session_label,
        notes_markdown=source_md,
        density=density,
        subject_style=str(spec.get("force_style") or "auto"),
        syllabus_text=syllabus_text,
    )
    elapsed = round(time.perf_counter() - t0, 2)
    compact_md = result["markdown"]
    _write_text(out_dir / "generated" / f"{label}.md", compact_md)
    metrics = analyze(
        label=label,
        course=course,
        session=session,
        expected_style=spec["expected_style"],
        source_md=source_md,
        compact_md=compact_md,
        generated_style=str(result.get("subject_style") or "unknown"),
        elapsed_sec=elapsed,
        api_usage=result.get("api_usage") or {},
        source_session_dir=session_dir,
    )
    _write_text(
        out_dir / "metrics" / f"{label}.json",
        json.dumps(metrics, ensure_ascii=False, indent=2),
    )
    print(
        json.dumps(
            {
                "label": label,
                "style": metrics["generated_style"],
                "source_eff": metrics["source_effective_chars"],
                "compact_eff": metrics["compact_effective_chars"],
                "ratio": metrics["compression_ratio"],
                "sec2_ratio": metrics["sec2_ratio_to_source"],
                "missing_topics": metrics["missing_topic_count"],
                "missing_sections": metrics["missing_required_sections"],
                "quiz": metrics["quiz_question_count"],
                "dup_h3": len(metrics["duplicate_h3_titles"]),
                "fences_ok": metrics["code_fences_balanced"],
                "elapsed": elapsed,
            },
            ensure_ascii=True,
        ),
        flush=True,
    )
    return metrics


def _backup_file(path: Path, backup_dir: Path, label: str) -> str | None:
    if not path.exists():
        return None
    backup_dir.mkdir(parents=True, exist_ok=True)
    dest = backup_dir / f"{label}.notes_compact.md"
    if dest.exists():
        ts = time.strftime("%Y%m%d-%H%M%S")
        dest = backup_dir / f"{label}.notes_compact.{ts}.md"
    shutil.copy2(path, dest)
    return str(dest)


def sync_one(label: str, spec: dict[str, str], targets: list[str], out_dir: Path) -> dict[str, Any]:
    generated_file = out_dir / "generated" / f"{label}.md"
    if not generated_file.exists():
        return {"label": label, "status": "skipped", "reason": "generated file missing"}
    text = read_text_flexible(generated_file)
    if len(text.strip()) < 500 or "## 1." not in text or "## 2." not in text:
        return {"label": label, "status": "skipped", "reason": "structural gate failed"}
    results: list[dict[str, Any]] = []
    for target in targets:
        base = SRC_BASE if target == "source" else CLIENT_BASE
        session_dir = base / spec["course"] / spec["session"]
        if not (session_dir / "notes" / "notes.md").exists():
            results.append(
                {
                    "target": target,
                    "status": "skipped",
                    "reason": f"missing notes.md at {session_dir}",
                }
            )
            continue
        dest = session_dir / "notes" / "notes_compact.md"
        backup = _backup_file(dest, out_dir / f"backups_{target}", label)
        _write_text(dest, text)
        results.append(
            {
                "target": target,
                "status": "synced",
                "path": str(dest),
                "backup": backup,
                "chars": UnifiedModelHub.count_effective_chars(text),
            }
        )
    return {"label": label, "status": "done", "targets": results}


def main() -> int:
    parser = argparse.ArgumentParser(description="Evaluate exam-prep compact notes")
    parser.add_argument("--only", nargs="*", choices=sorted(SESSIONS), default=[])
    parser.add_argument("--all", action="store_true", help="generate all configured sessions")
    parser.add_argument("--density", default="standard", choices=("concise", "standard", "derivation"))
    parser.add_argument("--out", default=str(DEFAULT_OUT))
    parser.add_argument(
        "--sync-targets",
        nargs="*",
        choices=("source", "client"),
        default=[],
        help="sync already generated notes to these targets; no generation is done",
    )
    args = parser.parse_args()
    out_dir = Path(args.out)
    labels = list(args.only)
    if args.all:
        labels = list(SESSIONS)
    if args.sync_targets:
        labels = labels or list(SESSIONS)
        sync_report = [
            sync_one(label, SESSIONS[label], args.sync_targets, out_dir)
            for label in labels
        ]
        _write_text(out_dir / "sync_report.json", json.dumps(sync_report, ensure_ascii=False, indent=2))
        print(json.dumps(sync_report, ensure_ascii=True), flush=True)
        return 0
    if not labels:
        parser.error("请指定 --only <label> 或 --all")
    out_dir.mkdir(parents=True, exist_ok=True)
    summary: list[dict[str, Any]] = []
    for label in labels:
        try:
            metrics = generate_one(label, SESSIONS[label], out_dir, args.density)
            summary.append({"label": label, "status": "ok", **metrics})
        except Exception as exc:  # noqa: BLE001 - report per-session isolation
            err = f"{type(exc).__name__}: {str(exc)[:300]}"
            summary.append({"label": label, "status": "error", "error": err})
            print(json.dumps({"label": label, "status": "error", "error": err}, ensure_ascii=True), flush=True)
    _write_text(out_dir / "summary.json", json.dumps(summary, ensure_ascii=False, indent=2))
    print(f"[done] wrote {out_dir / 'summary.json'}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
