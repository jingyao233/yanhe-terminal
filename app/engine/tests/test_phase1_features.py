"""Phase 1 tests: SecretStore, local transcript import (.txt/.srt/.json), UnifiedModelHub, and multi-format export."""

from pathlib import Path

from PIL import Image

from yanhe_engine.kernel.config import LlmPolicyConfig
from yanhe_engine.kernel.secrets import SecretStore
from yanhe_engine.pipeline.exporter import export_session_artifact
from yanhe_engine.pipeline.model_hub import UnifiedModelHub
from yanhe_engine.pipeline.transcript_io import load_local_transcript


def test_secret_store_roundtrip(tmp_path: Path) -> None:
    store = SecretStore(tmp_path / "_config")
    store.set_yanhe_token("tok_abc_123")
    store.set_llm_api_key("sk-test-999")
    assert store.get_yanhe_token() == "tok_abc_123"
    assert store.get_llm_api_key() == "sk-test-999"


def test_load_local_transcript_formats(tmp_path: Path) -> None:
    txt_file = tmp_path / "lec.txt"
    txt_file.write_text("第一句\n\n第二句", encoding="utf-8")
    assert len(load_local_transcript(txt_file)) == 2

    srt_file = tmp_path / "lec.srt"
    srt_file.write_text(
        "1\n00:00:01,000 --> 00:00:04,500\n今天讲组合体读图\n\n2\n00:00:05,000 --> 00:00:08,000\n注意虚实线\n",
        encoding="utf-8",
    )
    srt_segs = load_local_transcript(srt_file)
    assert len(srt_segs) == 2
    assert srt_segs[0]["start"] == 1.0
    assert "组合体读图" in srt_segs[0]["text"]


def test_unified_model_hub_fallbacks() -> None:
    hub = UnifiedModelHub(LlmPolicyConfig(), api_key="")
    assert not hub.is_ready
    assert hub.summarize_hotwords(["矩阵"], ["矩阵"]) == ["矩阵"]
    assert hub.summarize_lecture_title(["组合体"], ["读图"], "默认标题") == "默认标题"
    assert hub.synthesize_notes(
        course_name="机械工程基础I",
        primary_title="组合体读图",
        time_slot="第14周",
        slides=[],
        cleaned_segments=[],
        hotwords=[],
    ) is None


def test_multi_format_exporter(tmp_path: Path) -> None:
    sess = tmp_path / "sess"
    (sess / "slides").mkdir(parents=True)
    (sess / "notes").mkdir(parents=True)
    (sess / "transcript").mkdir(parents=True)

    img = Image.new("RGB", (320, 180), color=(240, 240, 240))
    img.save(sess / "slides" / "slide_001.png")
    (sess / "slides" / "slides_index.json").write_text(
        '{"slides": [{"slide_id": "slide_001", "image": "slide_001.png", "ocr_text": "组合体读图"}]}',
        encoding="utf-8",
    )
    (sess / "notes" / "notes.md").write_text("# 组合体读图\n\n- 关键视图\n", encoding="utf-8")
    (sess / "transcript" / "transcript_cleaned.json").write_text(
        '[{"start": 1.0, "end": 4.0, "text": "欢迎上课"}]',
        encoding="utf-8",
    )

    assert export_session_artifact(sess, "pdf").exists()
    assert export_session_artifact(sess, "pptx").exists()
    assert export_session_artifact(sess, "docx").exists()
    assert export_session_artifact(sess, "srt").exists()
