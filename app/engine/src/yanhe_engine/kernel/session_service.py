"""Session, course, transcript, note, and schedule business helpers extracted from server.py."""

from __future__ import annotations

import json
import os
import shutil
import stat
import time
from pathlib import Path
from typing import Any

from fastapi import HTTPException

from yanhe_engine.kernel.jsonio import load_json_or, read_text_flexible
from yanhe_engine.kernel.runtime import ctx
from yanhe_engine.kernel.schedule import (
    ScheduleItem,
    collect_ddl_evidence_blocks,
    detect_conflicts,
    extract_ddl_candidates,
    is_similar_schedule_item,
)
from yanhe_engine.kernel.storage import sanitize_segment


def _on_rm_error(func: Any, path: str, _exc: Any) -> None:
    os.chmod(path, stat.S_IWRITE)
    func(path)


def delete_directory_under_root(dir_path: str) -> Path:
    target = Path(dir_path).resolve()
    root = ctx.store.root.resolve()
    if target == root or not target.is_relative_to(root) or target.name.startswith("_"):
        raise HTTPException(status_code=403, detail="Access denied")
    if target.exists() and target.is_dir():
        shutil.rmtree(target, onerror=_on_rm_error)
    return target


def read_session_detail(session_dir: str) -> dict[str, Any]:
    target = Path(session_dir).resolve()
    if not target.is_relative_to(ctx.store.root.resolve()):
        raise HTTPException(status_code=403, detail="Access outside download root denied")
    slides_idx = target / "slides" / "slides_index.json"
    slides_data = load_json_or(slides_idx, {"slides": []}) if slides_idx.exists() else {"slides": []}
    slides_pdf = target / "slides" / "slides.pdf"
    hotwords_file = target / "transcript" / "hotwords.txt"
    hotwords = read_text_flexible(hotwords_file).splitlines() if hotwords_file.exists() else []
    cleaned_txt = target / "transcript" / "transcript_cleaned.txt"
    cleaned_json = target / "transcript" / "transcript_cleaned.json"
    transcript_preview = (
        read_text_flexible(cleaned_txt).splitlines()[:120] if cleaned_txt.exists() else []
    )
    transcript_segments = (
        load_json_or(cleaned_json, []) if cleaned_json.exists() else []
    )
    notes_file = target / "notes" / "notes.md"
    notes_markdown = read_text_flexible(notes_file) if notes_file.exists() else ""
    compact_file = target / "notes" / "notes_compact.md"
    notes_compact_markdown = read_text_flexible(compact_file) if compact_file.exists() else ""
    video_file = next((p for p in (target / "media").glob("*.mp4")), None)
    return {
        "session_dir": str(target),
        "slides_dir": str(target / "slides"),
        "slides_pdf_path": str(slides_pdf) if slides_pdf.exists() else None,
        "video_path": str(video_file) if video_file else None,
        "slides": slides_data.get("slides", []),
        "video_clips": slides_data.get("video_clips", []),
        "non_ppt_filtered": slides_data.get("non_ppt_filtered", 0),
        "revisit_merged": slides_data.get("revisit_merged", 0),
        "hotwords": hotwords,
        "transcript_preview": transcript_preview,
        "transcript_segments": transcript_segments,
        "notes_markdown": notes_markdown,
        "notes_compact_markdown": notes_compact_markdown,
    }


def move_session_to_course(session_dir: str, target_course: str) -> dict[str, Any]:
    target = Path(session_dir).resolve()
    target_course = target_course.strip()
    root = ctx.store.root.resolve()
    if not target_course:
        raise HTTPException(status_code=400, detail="目标课程名称不能为空")
    if target == root or not target.is_relative_to(root) or not target.exists():
        raise HTTPException(status_code=403, detail="Access denied or session not found")

    semester = target.parent.parent.name if target.parent.parent != root else "2026-2027-1"
    dest_course_dir = ctx.store.course_dir(semester, target_course)
    dest = dest_course_dir / target.name
    if dest == target:
        return {"status": "unchanged", "session_dir": str(target)}
    if dest.exists():
        dest = dest_course_dir / f"{target.name}_{time.strftime('%H%M%S')}"
    old_course_dir = target.parent
    old_label = target.name
    shutil.move(str(target), str(dest))

    meta_file = dest / "meta.json"
    if meta_file.exists():
        meta = load_json_or(meta_file, {})
        if isinstance(meta, dict):
            meta["course_name"] = dest_course_dir.name
            meta_file.write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")

    # Sync session_order from source course to destination course
    src_course_meta_file = old_course_dir / "course.json"
    if src_course_meta_file.exists():
        src_meta = load_json_or(src_course_meta_file, {})
        if isinstance(src_meta, dict) and isinstance(src_meta.get("session_order"), list):
            new_order = [x for x in src_meta["session_order"] if x != old_label]
            if len(new_order) != len(src_meta["session_order"]):
                src_meta["session_order"] = new_order
                src_course_meta_file.write_text(json.dumps(src_meta, indent=2, ensure_ascii=False), encoding="utf-8")
    dst_course_meta_file = dest_course_dir / "course.json"
    dst_meta = load_json_or(dst_course_meta_file, {}) if dst_course_meta_file.exists() else {}
    if isinstance(dst_meta, dict):
        dst_order = dst_meta.get("session_order") if isinstance(dst_meta.get("session_order"), list) else []
        if dest.name not in dst_order:
            dst_order.append(dest.name)
            dst_meta["session_order"] = dst_order
            dst_course_meta_file.write_text(json.dumps(dst_meta, indent=2, ensure_ascii=False), encoding="utf-8")

    # Migrate exam-prep mastery status key from source course to destination course
    src_prog_file = old_course_dir / "_exam_prep" / "progress.json"
    if src_prog_file.exists():
        src_prog = load_json_or(src_prog_file, {})
        if isinstance(src_prog, dict) and isinstance(src_prog.get("session_status"), dict):
            if old_label in src_prog["session_status"]:
                moved_status = src_prog["session_status"].pop(old_label)
                src_prog_file.write_text(json.dumps(src_prog, indent=2, ensure_ascii=False), encoding="utf-8")
                dst_prog_file = dest_course_dir / "_exam_prep" / "progress.json"
                dst_prog = load_json_or(dst_prog_file, {}) if dst_prog_file.exists() else {}
                if not isinstance(dst_prog, dict):
                    dst_prog = {}
                dst_status_map = dst_prog.setdefault("session_status", {})
                if isinstance(dst_status_map, dict):
                    dst_status_map[dest.name] = moved_status
                    dst_prog_file.parent.mkdir(parents=True, exist_ok=True)
                    dst_prog_file.write_text(json.dumps(dst_prog, indent=2, ensure_ascii=False), encoding="utf-8")

    return {"status": "moved", "session_dir": str(dest), "course_name": dest_course_dir.name}


def rename_course_directory(course_dir: str, new_name: str) -> dict[str, Any]:
    target = Path(course_dir).resolve()
    root = ctx.store.root.resolve()
    if target == root or not target.is_relative_to(root) or not target.exists() or not target.is_dir():
        raise HTTPException(status_code=403, detail="课程目录不存在或无权操作")
    safe_name = sanitize_segment(new_name, "")
    if not safe_name:
        raise HTTPException(status_code=400, detail="新课程名称不能为空")
    dest = target.parent / safe_name
    if dest == target:
        return {"status": "unchanged", "course_dir": str(target), "course_name": target.name}
    if dest.exists():
        raise HTTPException(status_code=400, detail=f"课程文件夹「{safe_name}」已存在")

    old_name = target.name
    semester = target.parent.name
    target.rename(dest)

    for sess_dir in dest.iterdir():
        if not sess_dir.is_dir():
            continue
        meta_file = sess_dir / "meta.json"
        if meta_file.exists():
            meta = load_json_or(meta_file, {})
            if isinstance(meta, dict):
                meta["course_name"] = safe_name
                meta_file.write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")

    old_key = f"{semester}/{old_name}"
    new_key = f"{semester}/{safe_name}"
    order = ctx.store.load_course_order()
    if order:
        updated = [new_key if k == old_key else k for k in order]
        ctx.store.save_course_order(updated)

    schedule_items = ctx.schedule_store.list_items()
    changed_schedule = False
    for item in schedule_items:
        if item.course_name == old_name:
            item.course_name = safe_name
            changed_schedule = True
    if changed_schedule:
        ctx.schedule_store.save_items(schedule_items)

    # Sync course_name inside _study_meta/mistakes.json
    mistakes_file = root / "_study_meta" / "mistakes.json"
    if mistakes_file.exists():
        mistakes = load_json_or(mistakes_file, [])
        if isinstance(mistakes, list):
            changed_mistakes = False
            for m in mistakes:
                if isinstance(m, dict) and str(m.get("course_name") or "") == old_name:
                    m["course_name"] = safe_name
                    changed_mistakes = True
            if changed_mistakes:
                mistakes_file.write_text(json.dumps(mistakes, indent=2, ensure_ascii=False), encoding="utf-8")

    return {
        "status": "renamed",
        "old_course_dir": str(target),
        "course_dir": str(dest),
        "course_name": safe_name,
    }


def rename_session_directory(session_dir: str, new_label: str) -> dict[str, Any]:
    target = Path(session_dir).resolve()
    root = ctx.store.root.resolve()
    if target == root or not target.is_relative_to(root) or not target.exists() or not target.is_dir():
        raise HTTPException(status_code=403, detail="课次目录不存在或无权操作")
    raw_label = new_label.strip()
    safe_label = sanitize_segment(raw_label, "")
    if not safe_label:
        raise HTTPException(status_code=400, detail="新课次名称不能为空")
    dest = target.parent / safe_label
    if dest == target:
        return {"status": "unchanged", "session_dir": str(target), "label": target.name}
    if dest.exists():
        raise HTTPException(status_code=400, detail=f"课次文件夹「{safe_label}」已存在")

    old_label = target.name
    target.rename(dest)

    meta_file = dest / "meta.json"
    meta: dict[str, Any] = load_json_or(meta_file, {}) if meta_file.exists() else {}
    if not isinstance(meta, dict):
        meta = {}
    meta["primary_title"] = raw_label
    meta["time_slot"] = raw_label
    meta_file.write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")

    course_meta_file = dest.parent / "course.json"
    if course_meta_file.exists():
        course_meta = load_json_or(course_meta_file, {})
        if isinstance(course_meta, dict):
            sess_order = course_meta.get("session_order")
            if isinstance(sess_order, list):
                course_meta["session_order"] = [safe_label if x == old_label else x for x in sess_order]
                course_meta_file.write_text(json.dumps(course_meta, indent=2, ensure_ascii=False), encoding="utf-8")

    # Migrate exam-prep mastery status key so renamed sessions keep their review state
    prog_file = dest.parent / "_exam_prep" / "progress.json"
    if prog_file.exists():
        prog = load_json_or(prog_file, {})
        if isinstance(prog, dict) and isinstance(prog.get("session_status"), dict):
            status_map = prog["session_status"]
            if old_label in status_map:
                status_map[safe_label] = status_map.pop(old_label)
                prog_file.write_text(json.dumps(prog, indent=2, ensure_ascii=False), encoding="utf-8")

    return {
        "status": "renamed",
        "old_session_dir": str(target),
        "session_dir": str(dest),
        "label": safe_label,
    }


def reorder_courses_order(ordered_paths: list[str]) -> dict[str, Any]:
    root = ctx.store.root.resolve()
    keys: list[str] = []
    for raw in ordered_paths:
        p = Path(raw).resolve()
        if p.is_relative_to(root) and p != root and p.parent != root:
            key = f"{p.parent.name}/{p.name}"
            if key not in keys:
                keys.append(key)
    ctx.store.save_course_order(keys)
    return {"status": "reordered", "order": keys}


def reorder_course_sessions(course_dir: str, ordered_labels: list[str]) -> dict[str, Any]:
    target = ctx.assert_in_root(course_dir)
    if not target.is_dir():
        raise HTTPException(status_code=404, detail="课程目录不存在")
    course_meta_file = target / "course.json"
    course_meta: dict[str, Any] = load_json_or(course_meta_file, {}) if course_meta_file.exists() else {}
    if not isinstance(course_meta, dict):
        course_meta = {}
    cleaned = [str(x).strip() for x in ordered_labels if str(x).strip()]
    course_meta["session_order"] = cleaned
    course_meta_file.write_text(json.dumps(course_meta, indent=2, ensure_ascii=False), encoding="utf-8")
    return {"status": "reordered", "session_order": cleaned}


def reproof_session_transcript(session_dir: str) -> dict[str, Any]:
    from yanhe_engine.pipeline.asr_cleanup import (
        HotwordHomophoneCorrector,
        SlideAlignedCorrector,
        TermGlossary,
    )
    from yanhe_engine.pipeline.model_hub import UnifiedModelHub
    from yanhe_engine.pipeline.note_synthesizer import (
        build_slide_context,
        find_models_dir,
        resolve_course_name,
    )
    from yanhe_engine.pipeline.transcript_polish import render_transcript_text

    target = Path(session_dir).resolve()
    if not target.is_relative_to(ctx.store.root.resolve()):
        raise HTTPException(status_code=403, detail="Access denied")

    cleaned_json = target / "transcript" / "transcript_cleaned.json"
    if not cleaned_json.exists():
        raise HTTPException(status_code=404, detail="当前课次暂无逐字稿，请先完成语音转写")

    cfg = ctx.config_mgr.load_global()
    hub = UnifiedModelHub(cfg.llm, ctx.secret_store.get_llm_api_key())
    if not hub.is_ready:
        raise HTTPException(status_code=400, detail="未配置统一大模型 API Key，无法执行 AI 校对")

    segments = load_json_or(cleaned_json, [])
    raw_backup = target / "transcript" / "asr_raw.json"
    if raw_backup.exists():
        try:
            raw_segments = load_json_or(raw_backup, [])
            if isinstance(raw_segments, list) and raw_segments:
                segments = raw_segments
        except Exception:
            pass
    hotwords_file = target / "transcript" / "hotwords.txt"
    hotwords = read_text_flexible(hotwords_file).splitlines() if hotwords_file.exists() else []

    models_dir = find_models_dir(target)
    glossary_custom = models_dir / "glossary.json" if models_dir else None
    glossary = TermGlossary.load_with_builtin(
        glossary_custom if glossary_custom and glossary_custom.exists() else None
    )

    slide_contexts = build_slide_context(target / "slides" / "slides_index.json")
    slide_corrector = SlideAlignedCorrector(slide_contexts)
    hotword_homophone = HotwordHomophoneCorrector(
        list(dict.fromkeys([*hotwords, *cfg.asr.custom_hotwords]))
    )
    if cfg.asr.local_homophone_correction:
        for seg in segments:
            cleaned_seg, _ = hotword_homophone.apply(str(seg.get("text", "")))
            seg["text"] = cleaned_seg
        slide_corrector.apply_to_segments(segments)

    cleaned, report = hub.proofread_transcript(
        segments,
        hotwords,
        course_name=resolve_course_name(target),
        context_blocks=slide_contexts,
        glossary=glossary,
        workers=3,
    )
    if report.windows_ok == 0:
        raise HTTPException(
            status_code=502,
            detail=f"AI 校对全部失败：{report.error or '未知原因'}",
        )
    if cfg.asr.local_homophone_correction:
        for seg in cleaned:
            fixed_seg, hw_pairs = hotword_homophone.apply(str(seg.get("text", "")))
            if fixed_seg != str(seg.get("text", "")):
                seg["text"] = fixed_seg
                report.glossary_fixes += len(hw_pairs)
        s_fixes, _ = slide_corrector.apply_to_segments(cleaned)
        report.glossary_fixes += s_fixes

    cleaned_json.write_text(json.dumps(cleaned, indent=2, ensure_ascii=False), encoding="utf-8")
    (target / "transcript" / "transcript_cleaned.txt").write_text(
        render_transcript_text(cleaned), encoding="utf-8"
    )
    (target / "transcript" / "proofread_report.json").write_text(
        json.dumps(report.to_dict(), indent=2, ensure_ascii=False), encoding="utf-8"
    )
    return {"status": "ok", "segments": cleaned, "report": report.to_dict()}


def ask_session_ai(
    session_dir: str,
    question: str,
    selected_text: str = "",
    *,
    slide_id: str = "",
    image_data_url: str = "",
    time_sec: float | None = None,
) -> dict[str, Any]:
    import base64
    from yanhe_engine.pipeline.model_hub import UnifiedModelHub

    target = Path(session_dir).resolve()
    if not target.is_relative_to(ctx.store.root.resolve()):
        raise HTTPException(status_code=403, detail="Access denied")
    cfg = ctx.config_mgr.load_global()
    hub = UnifiedModelHub(cfg.llm, ctx.secret_store.get_llm_api_key())
    cleaned_json = target / "transcript" / "transcript_cleaned.json"
    slides_idx = target / "slides" / "slides_index.json"
    segs = load_json_or(cleaned_json, []) if cleaned_json.exists() else []
    slides = load_json_or(slides_idx, {}).get("slides", []) if slides_idx.exists() else []

    resolved_img_url = image_data_url.strip()
    if not resolved_img_url and slide_id:
        matched = next((s for s in slides if str(s.get("slide_id", "")) == slide_id), None)
        if matched and matched.get("image"):
            img_file = target / "slides" / str(matched["image"])
            if img_file.exists():
                b64 = base64.b64encode(img_file.read_bytes()).decode("ascii")
                ext = img_file.suffix.lstrip(".").lower() or "png"
                resolved_img_url = f"data:image/{ext};base64,{b64}"

    return hub.ask_question(
        question=question,
        selected_text=selected_text,
        transcript_segments=segs,
        slides=slides,
        slide_id=slide_id,
        image_data_url=resolved_img_url,
        time_sec=time_sec,
    )


def import_bit_schedule_items(raw_items: Any) -> dict[str, Any]:
    if isinstance(raw_items, str):
        raw_items = json.loads(raw_items)
    existing = ctx.schedule_store.list_items()
    seen_keys = {(x.kind, x.course_name, x.date, x.start_time) for x in existing}
    added = 0
    for entry in raw_items or []:
        if not isinstance(entry, dict):
            continue
        course = str(entry.get("kcmc") or entry.get("course_name") or entry.get("name") or "教务课程")
        title = str(entry.get("title") or entry.get("kcxzmc") or entry.get("jxbmc") or course)
        date = str(entry.get("date") or entry.get("ksrq") or "2026-12-20")[:10]
        loc = str(entry.get("jxdd") or entry.get("jsmc") or entry.get("location") or "")
        kind = "exam" if ("ksrq" in entry or entry.get("kind") == "exam") else "class"
        start_time = str(entry.get("start_time") or "08:00")
        key = (kind, course, date, start_time)
        if key in seen_keys:
            continue
        seen_keys.add(key)
        existing.append(
            ScheduleItem(
                kind=kind,  # type: ignore[arg-type]
                course_name=course,
                title=title,
                date=date,
                start_time=start_time,
                end_time=str(entry.get("end_time") or "09:40"),
                location=loc,
                confirmed=True,
                source="auto",
            )
        )
        added += 1
    ctx.schedule_store.save_items(existing)
    return {"added": added, "items": [x.model_dump() for x in existing], "conflicts": detect_conflicts(existing)}


def _extract_ddl_for_dir(target: Path, hub: Any) -> list[ScheduleItem]:
    course_name = target.parent.name
    session_label = target.name
    meta_file = target / "meta.json"
    if meta_file.exists():
        meta = load_json_or(meta_file, {})
        if isinstance(meta, dict):
            course_name = str(meta.get("course_name") or course_name)
            session_label = str(meta.get("time_slot") or session_label)

    evidence = collect_ddl_evidence_blocks(target)
    if not evidence:
        return []

    if hub is not None and hub.is_ready:
        ai_items = hub.extract_ddl_items(
            course_name=course_name,
            session_label=session_label,
            evidence_blocks=evidence,
        )
        if ai_items:
            out: list[ScheduleItem] = []
            for row in ai_items:
                kind = row["kind"]
                out.append(
                    ScheduleItem(
                        kind=kind,
                        course_name=course_name,
                        title=row["title"],
                        date=row.get("date", ""),
                        start_time="23:59" if kind == "ddl" else "09:00",
                        end_time="23:59" if kind == "ddl" else "11:00",
                        location=row.get("location", ""),
                        notes=row.get("notes", ""),
                        confirmed=False,
                        source="auto",
                    )
                )
            return out

    return extract_ddl_candidates(
        course_name=course_name,
        texts=[b["text"] for b in evidence],
        default_date="",
    )


def extract_ddl_from_session(session_dir: str = "", *, course_name: str = "") -> dict[str, Any]:
    from yanhe_engine.pipeline.model_hub import UnifiedModelHub

    cfg = ctx.config_mgr.load_global()
    hub = UnifiedModelHub(cfg.llm, ctx.secret_store.get_llm_api_key())
    targets: list[Path] = []
    if session_dir.strip():
        target = Path(session_dir).resolve()
        if not target.is_relative_to(ctx.store.root.resolve()):
            raise HTTPException(status_code=403, detail="Access denied")
        targets.append(target)
    elif course_name.strip():
        wanted = course_name.strip()
        for course in ctx.store.list_courses():
            if str(course.get("course_name", "")).strip() == wanted:
                for sess in course.get("sessions") or []:
                    spath = Path(str(sess.get("path", ""))).resolve()
                    if spath.is_dir() and spath.is_relative_to(ctx.store.root.resolve()):
                        targets.append(spath)
        if not targets:
            raise HTTPException(status_code=404, detail=f"未找到课程《{wanted}》的已归档课次")
    else:
        raise HTTPException(status_code=400, detail="请指定要识取的课次或课程名称")

    candidates: list[ScheduleItem] = []
    for t in targets:
        try:
            candidates.extend(_extract_ddl_for_dir(t, hub))
        except Exception:
            continue

    existing = ctx.schedule_store.list_items()
    added: list[ScheduleItem] = []
    for cand in candidates:
        if any(is_similar_schedule_item(cand, ex) for ex in existing):
            continue
        if any(is_similar_schedule_item(cand, ex) for ex in added):
            continue
        added.append(cand)
    if added:
        ctx.schedule_store.save_items(existing + added)
    all_items = ctx.schedule_store.list_items()
    return {
        "added": len(added),
        "scanned_sessions": len(targets),
        "used_ai": bool(hub.is_ready),
        "items": [x.model_dump() for x in all_items],
        "conflicts": detect_conflicts(all_items),
    }


def extract_ddl_from_image(image_path: str, *, course_name: str = "") -> dict[str, Any]:
    """OCR a notification/syllabus/assignment screenshot and extract structured DDL items."""
    import cv2
    import numpy as np

    from yanhe_engine.pipeline.model_hub import UnifiedModelHub
    from yanhe_engine.pipeline.slide_extractor import get_ocr_engine

    img_file = Path(image_path).expanduser().resolve()
    if not img_file.exists() or not img_file.is_file():
        raise HTTPException(status_code=400, detail="找不到指定的图片文件")

    raw_bytes = np.fromfile(str(img_file), dtype=np.uint8)
    bgr = cv2.imdecode(raw_bytes, cv2.IMREAD_COLOR)
    if bgr is None or bgr.size == 0:
        raise HTTPException(status_code=400, detail="无法解码图片，请确认是常见的 PNG/JPG/WEBP 格式")

    cfg = ctx.config_mgr.load_global()
    ocr_engine = get_ocr_engine(use_gpu=cfg.hardware.prefer_gpu)
    ocr_text = ocr_engine.extract_text(bgr).strip()
    if not ocr_text:
        raise HTTPException(status_code=400, detail="未能从图片中识别出文字内容")

    target_course = course_name.strip() or "通用课程"
    hub = UnifiedModelHub(cfg.llm, ctx.secret_store.get_llm_api_key())
    candidates: list[ScheduleItem] = []

    if hub.is_ready:
        ai_items = hub.extract_ddl_items(
            course_name=target_course,
            session_label="图片通知导入",
            evidence_blocks=[{"source": "image", "label": img_file.name, "text": ocr_text}],
        )
        for row in ai_items:
            kind = row["kind"]
            candidates.append(
                ScheduleItem(
                    kind=kind,
                    course_name=target_course,
                    title=row["title"],
                    date=row.get("date", ""),
                    start_time="23:59" if kind == "ddl" else "09:00",
                    end_time="23:59" if kind == "ddl" else "11:00",
                    location=row.get("location", ""),
                    notes=row.get("notes", ""),
                    confirmed=False,
                    source="auto",
                )
            )

    if not candidates:
        candidates = extract_ddl_candidates(
            course_name=target_course,
            texts=[ocr_text],
            default_date="",
        )

    existing = ctx.schedule_store.list_items()
    added: list[ScheduleItem] = []
    for cand in candidates:
        if any(is_similar_schedule_item(cand, ex) for ex in existing):
            continue
        if any(is_similar_schedule_item(cand, ex) for ex in added):
            continue
        added.append(cand)

    if added:
        ctx.schedule_store.save_items(existing + added)
    all_items = ctx.schedule_store.list_items()
    return {
        "added": len(added),
        "ocr_chars": len(ocr_text),
        "used_ai": bool(hub.is_ready),
        "items": [x.model_dump() for x in all_items],
        "conflicts": detect_conflicts(all_items),
    }
