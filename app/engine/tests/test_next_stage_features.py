"""Unit tests for next-stage features: diagnostics, ICS, backup, handout PDF, study pack, ErrorBook, Pomodoro, ecosystem."""

from __future__ import annotations

import base64
import json
from pathlib import Path
import time

from PIL import Image

from yanhe_engine.kernel.diagnostics import (
    check_token_status,
    create_library_backup,
    export_schedule_ics,
)
from yanhe_engine.kernel.ecosystem import detect_platform_url, export_note_ecosystem
from yanhe_engine.kernel.handout import generate_handout_pdf
from yanhe_engine.kernel.media_tools import (
    build_knowledge_graph,
    enhance_slide_image,
    global_transcript_search,
    merge_two_slides,
)
from yanhe_engine.kernel.schedule import ScheduleItem
from yanhe_engine.kernel.study_tools import (
    StudyJsonStore,
    estimate_llm_cost,
    generate_study_pack_local,
    refine_note_selection,
)


def _make_jwt(exp: int) -> str:
    hdr = base64.urlsafe_b64encode(b'{"alg":"HS256"}').decode().rstrip("=")
    pay = base64.urlsafe_b64encode(json.dumps({"exp": exp}).encode()).decode().rstrip("=")
    return f"{hdr}.{pay}.sig"


def test_token_status_check() -> None:
    assert check_token_status("")["has_token"] is False
    expired = check_token_status(_make_jwt(int(time.time()) - 100))
    assert expired["expired"] is True and expired["valid"] is False
    valid = check_token_status(_make_jwt(int(time.time()) + 3600))
    assert valid["valid"] is True and valid["expired"] is False


def test_export_ics_and_backup(tmp_path: Path) -> None:
    items = [
        ScheduleItem(
            kind="exam",
            course_name="人工智能与计算科学A",
            title="期末考试",
            date="2026-12-19",
            start_time="18:30",
            end_time="20:30",
            location="理教楼106",
            confirmed=True,
        )
    ]
    ics = export_schedule_ics(items)
    assert "BEGIN:VCALENDAR" in ics
    assert "DTSTART;TZID=Asia/Shanghai:20261219T183000" in ics
    assert "理教楼106" in ics

    course_dir = tmp_path / "2026-2027-1" / "TestCourse" / "Session1"
    course_dir.mkdir(parents=True)
    (course_dir / "notes.md").write_text("# Notes", encoding="utf-8")
    (course_dir / "video.mp4").write_bytes(b"fake-video")
    backup = create_library_backup(tmp_path, include_media=False)
    assert backup["file_count"] == 1
    assert Path(backup["path"]).exists()


def test_handout_pdf_generation(tmp_path: Path) -> None:
    slides_dir = tmp_path / "slides"
    slides_dir.mkdir(parents=True)
    for i in range(1, 5):
        img = Image.new("RGB", (640, 360), (15, 15, 15))
        img.save(slides_dir / f"slide_00{i}.png")
    pdf_path = generate_handout_pdf(tmp_path, grid="2x2", invert_ink=True)
    assert pdf_path.exists()
    assert pdf_path.stat().st_size > 1000


def test_study_pack_cost_mistakes_pomodoro(tmp_path: Path) -> None:
    notes = "# 第一章\n- 重点：牛顿第二定律 F = ma 是必考核心公式\n- 动量守恒：外力和为零时系统总动量不变"
    cost = estimate_llm_cost(notes, "qwen3.5-flash")
    assert cost["input_tokens"] >= 100
    pack = generate_study_pack_local(tmp_path / "Course" / "Sess1", notes)
    assert len(pack["quiz"]) >= 2
    assert Path(pack["anki_csv_path"]).exists()
    assert Path(pack["cheat_sheet_path"]).exists()

    refined = refine_note_selection("重点：x = a + b")
    assert "$x = a + b$" in refined
    assert "**[重点]**" in refined

    st = StudyJsonStore(tmp_path)
    st.add_mistake("数学分析", "洛必达法则适用条件", "必须是 0/0 或 inf/inf 型")
    assert len(st.list_mistakes()) == 1
    pomo = st.log_pomodoro(25, "数学分析")
    assert pomo["total_minutes"] == 25 and pomo["sessions_count"] == 1


def test_platform_detect_and_ecosystem_export(tmp_path: Path) -> None:
    assert detect_platform_url("https://www.yanhekt.cn/session/123456")["platform"] == "yanhe"
    assert detect_platform_url("https://www.yuketang.cn/v2/web/index")["platform"] == "yuketang"
    assert detect_platform_url("https://www.icourse163.org/course/BIT-123")["platform"] == "mooc"

    sess = tmp_path / "数学分析" / "第1周"
    sess.mkdir(parents=True)
    obs = export_note_ecosystem(sess, "obsidian", "# 极限\n内容")
    assert "[[数学分析]]" in obs.read_text(encoding="utf-8")


def test_media_tools_enhance_merge_search_graph(tmp_path: Path) -> None:
    sess = tmp_path / "2026-2027-1" / "信号与系统" / "第1讲"
    slides_dir = sess / "slides"
    tr_dir = sess / "transcript"
    slides_dir.mkdir(parents=True)
    tr_dir.mkdir(parents=True)

    Image.new("RGB", (320, 180), (40, 40, 40)).save(slides_dir / "slide_001.png")
    Image.new("RGB", (320, 180), (60, 60, 60)).save(slides_dir / "slide_002.png")
    (slides_dir / "slides_index.json").write_text(
        json.dumps({"slides": [{"slide_id": "slide_001"}, {"slide_id": "slide_002"}], "hotwords": ["傅里叶变换"]}),
        encoding="utf-8",
    )
    (sess / "meta.json").write_text(json.dumps({"course_name": "信号与系统"}), encoding="utf-8")
    (tr_dir / "transcript_cleaned.json").write_text(
        json.dumps([{"start": 12.5, "text": "今天我们讲解傅里叶变换的物理意义"}]),
        encoding="utf-8",
    )

    assert enhance_slide_image(sess, "slide_001")["status"] == "enhanced"
    merged = merge_two_slides(sess, "slide_001", "slide_002")
    assert merged["removed"] == "slide_002"
    assert not (slides_dir / "slide_002.png").exists()

    hits = global_transcript_search(tmp_path, "傅里叶")
    assert len(hits) == 1 and hits[0]["start_sec"] == 12.5

    kg = build_knowledge_graph(tmp_path)
    assert any(n["label"] == "信号与系统" for n in kg["nodes"])
    assert any(n["label"] == "傅里叶变换" for n in kg["nodes"])


def test_fastapi_endpoints_smoke() -> None:
    from fastapi.testclient import TestClient
    from yanhe_engine.server import app

    client = TestClient(app)
    assert client.get("/api/health").status_code == 200
    plugins = client.get("/api/plugins").json()
    assert len(plugins) >= 5
    assert client.get("/api/auth/yanhe/status").status_code == 200
    cost_res = client.post("/api/notes/estimate-cost", json={"text": "测试文本"})
    assert cost_res.status_code == 200 and "estimated_cost_rmb" in cost_res.json()
    ref_res = client.post("/api/notes/refine-selection", json={"selected_text": "重点：y = 2x + 1"})
    assert ref_res.status_code == 200 and "$y = 2x + 1$" in ref_res.json()["refined_text"]
    assert client.get("/api/study/mistakes").status_code == 200
    assert client.get("/api/study/pomodoro").status_code == 200
    assert client.get("/api/knowledge-graph").status_code == 200
    assert client.get("/api/search/global?q=test").status_code == 200
    assert client.get("/api/schedule/export-ics").status_code == 200
    assert client.post("/api/platform/detect", json={"input": "https://www.yuketang.cn/"}).json()["platform"] == "yuketang"


def test_asr_cleanup_ppt_noise_and_secret_separation(tmp_path: Path) -> None:
    from yanhe_engine.kernel.secrets import SecretStore
    from yanhe_engine.pipeline.asr_engines import dedup_and_merge_segments
    from yanhe_engine.pipeline.ppt_filter import clean_ppt_ocr_text

    sec = SecretStore(tmp_path)
    sec.set_llm_api_key("llm-key-123")
    sec.set_asr_api_key("asr-key-456")
    assert sec.get_llm_api_key() == "llm-key-123"
    assert sec.get_asr_api_key() == "asr-key-456"

    raw_segs = [
        {"start": 0.0, "end": 1.5, "text": "在邊的心肢, 在邊的心肢, 在邊的心肢, 在邊的心肢"},
        {"start": 5.0, "end": 6.5, "text": "今天我们讲解傅里叶级数"},
        {"start": 6.8, "end": 8.2, "text": "它是信号分析的核心工具。"},
    ]
    merged = dedup_and_merge_segments(raw_segs)
    assert len(merged) == 2
    assert merged[0]["text"] == "在边的心肢"
    assert "傅里叶级数，它是信号分析的核心工具" in merged[1]["text"]

    ocr_clean = clean_ppt_ocr_text("电子信息导论.pptx-PowerPoint Preview\n开始\n插入\n核心概念：傅里叶变换\nE")
    assert "PowerPoint" not in ocr_clean and "开始" not in ocr_clean
    assert "核心概念：傅里叶变换" in ocr_clean


def test_t2s_prompt_echo_and_unclosed_fences() -> None:
    from yanhe_engine.pipeline.asr_engines import dedup_and_merge_segments, to_simplified_chinese
    from yanhe_engine.pipeline.model_hub import UnifiedModelHub

    assert to_simplified_chinese("神經網路與圖像訓練架構翻譯") == "神经网络与图像训练架构翻译"

    segs = [
        {"start": 0.0, "end": 2.0, "text": "请使用标准简体中文与标点符号输出。"},
        {"start": 2.1, "end": 5.0, "text": "這是一個神經網路訓練架構。"},
    ]
    merged = dedup_and_merge_segments(segs)
    assert len(merged) == 1
    assert merged[0]["text"] == "这是一个神经网络训练架构。"

    unclosed = "## 第二部分\n```mermaid\nmindmap\n  root((AI))"
    closed = UnifiedModelHub._close_unclosed_fences(unclosed)
    assert closed.strip().endswith("\n```")
    assert closed.count("```") == 2


def test_prune_transient_transition_slides(tmp_path: Path) -> None:
    from yanhe_engine.pipeline.ppt_filter import GlobalSlideDeduplicator

    dedup = GlobalSlideDeduplicator()
    p1 = tmp_path / "slide_001.png"
    p2 = tmp_path / "slide_002.png"
    p3 = tmp_path / "slide_003.png"
    p1.write_bytes(b"png1")
    p2.write_bytes(b"png2")
    p3.write_bytes(b"png3")

    dedup.register_observation(phash_str="0000000000000000", ocr_text="第一页内容", image_path=p1, start_sec=0.0, end_sec=30.0)
    dedup.register_observation(phash_str="00ff00ff00ff00ff", ocr_text="转场动画帧", image_path=p2, start_sec=30.0, end_sec=31.0)
    dedup.register_observation(phash_str="ffff0000ffff0000", ocr_text="第二页内容", image_path=p3, start_sec=31.0, end_sec=80.0)

    removed = dedup.prune_transient_slides(min_duration_sec=2.5)
    assert removed == 1
    assert len(dedup.slides) == 2
    assert not p3.exists()
    assert dedup.slides[0].slide_id == "slide_001"
    assert dedup.slides[1].slide_id == "slide_002"
    assert dedup.slides[1].image_path.name == "slide_002.png"
    assert dedup.slides[1].image_path.read_bytes() == b"png3"
