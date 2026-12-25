"""Phase 1 blindspot tests: pipeline skip-step matrix, system dir isolation, move/rename linkage, special paths."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image

from yanhe_engine.kernel.config import LlmPolicyConfig
from yanhe_engine.kernel.handout import generate_course_favorites_handout_pdf, generate_handout_pdf
from yanhe_engine.kernel.runtime import ctx
from yanhe_engine.kernel.session_service import move_session_to_course, rename_course_directory
from yanhe_engine.kernel.storage import LocalStore
from yanhe_engine.pipeline.model_hub import UnifiedModelHub
from yanhe_engine.pipeline.note_synthesizer import generate_structured_notes
from yanhe_engine.pipeline.proofreader import merge_notes_preserving_locks
from yanhe_engine.server import app


def _make_session(
    root: Path,
    course: str,
    label: str,
    *,
    with_slides: bool = True,
    with_notes: bool = True,
    with_transcript: bool = False,
    with_favorites: bool = False,
    with_annotations: bool = False,
) -> Path:
    sdir = root / "2026-2027-1" / course / label
    sdir.mkdir(parents=True, exist_ok=True)
    meta = {
        "course_name": course,
        "primary_title": label,
        "time_slot": label,
        "session_id": f"sid_{label}",
        "status": "completed",
    }
    (sdir / "meta.json").write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    if with_slides:
        sd = sdir / "slides"
        sd.mkdir(exist_ok=True)
        Image.new("RGB", (320, 180), color=(240, 240, 240)).save(sd / "slide_001.png")
        (sd / "slides_index.json").write_text(
            json.dumps(
                {
                    "slides": [
                        {
                            "slide_id": "slide_001",
                            "image": "slide_001.png",
                            "ocr_text": "牛顿第二定律\nF = ma\n抖音号 123456\n非",
                            "segments": [{"start_sec": 10.0, "end_sec": 60.0}],
                        }
                    ]
                },
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
        if with_favorites:
            (sd / "favorites.json").write_text(
                json.dumps({"slide_001": {"note": "必考公式", "created_at": "2026-12-25T10:00:00"}}, ensure_ascii=False),
                encoding="utf-8",
            )
        if with_annotations:
            (sd / "annotations.json").write_text(
                json.dumps({"slide_001": "data:image/png;base64,iVBORw0KGgo="}, ensure_ascii=False),
                encoding="utf-8",
            )
    if with_transcript:
        td = sdir / "transcript"
        td.mkdir(exist_ok=True)
        segs = [{"start": 12.0, "end": 30.0, "text": "今天我们讲解牛顿第二定律的矢量形式。"}]
        (td / "transcript_cleaned.json").write_text(json.dumps(segs, ensure_ascii=False), encoding="utf-8")
    if with_notes:
        nd = sdir / "notes"
        nd.mkdir(exist_ok=True)
        (nd / "notes.md").write_text(
            "# 旧笔记\n\n<!-- USER_LOCK_START -->\n用户手写总结：期末一定考。\n<!-- USER_LOCK_END -->\n",
            encoding="utf-8",
        )
    return sdir


# --- 1. Skip-step matrix ---

def test_blindspot_ppt_only_plus_notes_with_and_without_key(tmp_path: Path) -> None:
    sdir = _make_session(tmp_path, "物理A", "第1周", with_slides=True, with_notes=False, with_transcript=False)
    paths = SimpleNamespace(root=sdir, notes=sdir / "notes")
    paths.notes.mkdir(exist_ok=True)

    # Without API key -> local fallback must strip watermark & single-char noise
    generate_structured_notes(
        session_paths=paths,
        slides_index_path=sdir / "slides" / "slides_index.json",
        cleaned_segments=[],
        hotwords=["牛顿第二定律", "抖音号", "非"],
    )
    local_md = (paths.notes / "notes.md").read_text(encoding="utf-8")
    assert "牛顿第二定律" in local_md
    assert "抖音号" not in local_md
    assert "- **非**" not in local_md

    # With API key -> synthesize_notes must NOT return None when slides exist & transcript is empty
    hub = UnifiedModelHub(LlmPolicyConfig(model="qwen3.5-flash"), api_key="sk-test")
    captured_users: list[str] = []

    def fake_chat(_sys: str, usr: str, max_tokens: int = 4096, retries: int = 2) -> str:
        captured_users.append(usr)
        return "## 核心考点与知识框架\n牛顿第二定律 [00:10] [PPT_1]"

    hub._chat = fake_chat  # type: ignore[method-assign]
    slides = json.loads((sdir / "slides" / "slides_index.json").read_text(encoding="utf-8"))["slides"]
    ai_md = hub.synthesize_notes(
        course_name="物理A",
        primary_title="第1周",
        time_slot="第1周",
        slides=slides,
        cleaned_segments=[],
        hotwords=["牛顿第二定律"],
    )
    assert ai_md is not None and "牛顿第二定律" in ai_md
    assert len(captured_users) == 1
    assert "牛顿第二定律" in captured_users[0]


def test_blindspot_audio_only_no_slides_notes(tmp_path: Path) -> None:
    sdir = _make_session(tmp_path, "思修", "第2周", with_slides=False, with_notes=False, with_transcript=True)
    paths = SimpleNamespace(root=sdir, notes=sdir / "notes")
    paths.notes.mkdir(exist_ok=True)
    segs = [{"start": 65.0, "end": 90.0, "text": "本节重点讨论价值判断与价值选择。"}]

    # Local fallback without slides_index.json must NOT crash
    generate_structured_notes(
        session_paths=paths,
        slides_index_path=sdir / "slides" / "slides_index.json",
        cleaned_segments=segs,
        hotwords=["价值判断"],
    )
    md = (paths.notes / "notes.md").read_text(encoding="utf-8")
    assert "价值判断与价值选择" in md
    assert "[01:05]" in md

    # AI notes without slides must also work
    hub = UnifiedModelHub(LlmPolicyConfig(model="qwen3.5-flash"), api_key="sk-test")
    hub._chat = lambda _s, _u, max_tokens=4096, retries=2: "## 核心考点与知识框架\n价值判断 [01:05]"  # type: ignore[method-assign]
    ai_md = hub.synthesize_notes(
        course_name="思修",
        primary_title="第2周",
        time_slot="第2周",
        slides=[],
        cleaned_segments=segs,
        hotwords=["价值判断"],
    )
    assert ai_md is not None and "[01:05]" in ai_md


def test_blindspot_rerun_preserves_user_lock_and_slide_sidecars(tmp_path: Path) -> None:
    sdir = _make_session(tmp_path, "力学", "第3周", with_slides=True, with_notes=True, with_favorites=True, with_annotations=True)
    existing = (sdir / "notes" / "notes.md").read_text(encoding="utf-8")
    merged = merge_notes_preserving_locks(existing, "# 新生成 AI 笔记\n\n正文内容。")
    assert "用户手写总结：期末一定考。" in merged
    assert (sdir / "slides" / "favorites.json").exists()
    assert (sdir / "slides" / "annotations.json").exists()


def test_blindspot_all_steps_unchecked_or_proofread_only_api(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr(ctx.store, "root", tmp_path)
    sdir = _make_session(tmp_path, "空流程测试", "第1周", with_slides=False, with_notes=False, with_transcript=False)
    client = TestClient(app)
    # Reproof when transcript does not exist should return readable 4xx (not 500)
    r = client.post("/api/transcript/reproof", json={"session_dir": str(sdir)})
    assert 400 <= r.status_code < 500
    assert r.json().get("detail")


# --- 2. System dir isolation, move/rename linkage, no-media & special paths ---

def test_blindspot_all_underscore_system_dirs_hidden(tmp_path: Path) -> None:
    _make_session(tmp_path, "正常课程", "第1周", with_slides=True, with_notes=True)
    course_dir = tmp_path / "2026-2027-1" / "正常课程"
    for sys_name in ("_exam_prep", "_config", "_runtime", "_models", "_backups", "_study_meta"):
        (course_dir / sys_name).mkdir(parents=True, exist_ok=True)
        (tmp_path / "2026-2027-1" / sys_name).mkdir(parents=True, exist_ok=True)
        (tmp_path / sys_name).mkdir(parents=True, exist_ok=True)

    store = LocalStore(tmp_path)
    courses = store.list_courses()
    assert len(courses) == 1
    assert courses[0]["course_name"] == "正常课程"
    assert [s["label"] for s in courses[0]["sessions"]] == ["第1周"]


def test_blindspot_move_and_rename_preserves_favorites_annotations_and_exports(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr(ctx.store, "root", tmp_path)
    sdir = _make_session(
        tmp_path,
        "源课程（含括号）",
        "第4周 星期二 第3大节",
        with_slides=True,
        with_notes=True,
        with_favorites=True,
        with_annotations=True,
    )
    dst_course = tmp_path / "2026-2027-1" / "目标课程 A、B"
    dst_course.mkdir(parents=True, exist_ok=True)

    moved = move_session_to_course(str(sdir), "目标课程 A、B")
    moved_dir = Path(moved["session_dir"])
    assert moved_dir.exists()
    assert (moved_dir / "slides" / "favorites.json").exists()
    assert (moved_dir / "slides" / "annotations.json").exists()

    # Export session handout & course favorites handout with no media/ directory and special chars in path
    h_pdf = generate_handout_pdf(moved_dir, grid="2x2", invert_ink=True)
    assert h_pdf.exists() and h_pdf.stat().st_size > 500
    f_pdf = generate_course_favorites_handout_pdf(dst_course, grid="2x2", invert_ink=True)
    assert f_pdf.exists() and f_pdf.stat().st_size > 500

    # Rename destination course and verify favorites API still works
    renamed = rename_course_directory(str(dst_course), "新课程（测试·重命名）")
    renamed_dir = Path(renamed["course_dir"])
    client = TestClient(app)
    resp = client.get("/api/course/slides/favorites", params={"course_dir": str(renamed_dir)})
    assert resp.status_code == 200
    assert resp.json()["count"] == 1
