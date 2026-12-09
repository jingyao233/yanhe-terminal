"""Tests for chronological chunk building in AI note synthesis.

Regression guard for the defect where audio-only spans (teacher talking between slide
switches) were appended after the whole lecture, so the note jumped back in time at the end.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path
from typing import Any

ENGINE_SRC = Path(__file__).resolve().parents[1] / "app" / "engine" / "src"
if str(ENGINE_SRC) not in sys.path:
    sys.path.insert(0, str(ENGINE_SRC))

from yanhe_engine.pipeline.model_hub import UnifiedModelHub  # noqa: E402

_BLOCK_START_RE = re.compile(r"^\[(?:PPT_\d+|纯语音讲解)\] \[(\d{2}):(\d{2})\]")


class _FakeHub:
    """Only the timestamp formatter is needed by `_build_lecture_time_chunks`."""

    _fmt_mmss = staticmethod(UnifiedModelHub._fmt_mmss)


def _build_chunks(slides: list[dict[str, Any]], segments: list[dict[str, Any]]) -> list[str]:
    return UnifiedModelHub._build_lecture_time_chunks(_FakeHub(), slides, segments)


def _block_starts_sec(chunks: list[str]) -> list[int]:
    starts: list[int] = []
    for chunk in chunks:
        for block in chunk.split("\n\n"):
            match = _BLOCK_START_RE.match(block)
            if match:
                starts.append(int(match.group(1)) * 60 + int(match.group(2)))
    return starts


def _slide(index: int, start: float, end: float, ocr: str) -> dict[str, Any]:
    return {
        "slide_id": f"slide_{index:03d}",
        "segments": [{"start_sec": start, "end_sec": end}],
        "ocr_text": ocr,
    }


def test_audio_only_span_is_placed_in_time_order() -> None:
    """换页时的零散发言必须留在它真实的时刻，不能被扔到整堂课最后。"""
    slides = [
        _slide(1, 0, 60, "第一页内容"),
        _slide(2, 120, 180, "第二页内容"),
    ]
    segments = [
        {"start": 10.0, "end": 20.0, "text": "第一页的讲解"},
        {"start": 70.0, "end": 80.0, "text": "换页时的闲聊"},
        {"start": 130.0, "end": 140.0, "text": "第二页的讲解"},
    ]

    chunks = _build_chunks(slides, segments)

    # 块头时间 = 这一段讲话真正开始的时刻（不是"这页 PPT 刚出现"的时刻）
    assert _block_starts_sec(chunks) == [10, 70, 130]
    joined = "\n\n".join(chunks)
    assert joined.index("第一页的讲解") < joined.index("换页时的闲聊") < joined.index("第二页的讲解")


def test_block_timestamps_never_go_backwards() -> None:
    """大范围散布的零散发言也要严格递增。"""
    slides = [_slide(i, (i - 1) * 600.0, (i - 1) * 600.0 + 300.0, f"第{i}页") for i in range(1, 6)]
    segments: list[dict[str, Any]] = []
    for i in range(1, 6):
        base = (i - 1) * 600.0
        segments.append({"start": base + 10, "end": base + 60, "text": f"第{i}页讲解"})
        segments.append({"start": base + 400, "end": base + 500, "text": f"第{i}页后的闲聊"})

    starts = _block_starts_sec(_build_chunks(slides, segments))

    assert starts == sorted(starts), f"时间戳出现倒序: {starts}"
    assert len(starts) == 10


def test_no_speech_segment_is_lost() -> None:
    """排序不能丢内容：每句话都必须出现且只出现一次。"""
    slides = [_slide(1, 0, 60, "第一页"), _slide(2, 600, 660, "第二页")]
    segments = [
        {"start": 5.0, "end": 9.0, "text": "甲"},
        {"start": 70.0, "end": 75.0, "text": "乙"},
        {"start": 605.0, "end": 610.0, "text": "丙"},
        {"start": 680.0, "end": 690.0, "text": "丁"},
    ]

    joined = "\n\n".join(_build_chunks(slides, segments))

    for text in ("甲", "乙", "丙", "丁"):
        assert joined.count(text) == 1, f"{text} 出现次数异常"


def test_continuation_parts_stay_adjacent() -> None:
    """同一页讲解被切成「续1/续2」时，续篇必须紧跟本体，不能被打乱。"""
    slides = [_slide(1, 0, 3000, "超长一页")]
    segments = [
        {"start": float(i * 100), "end": float(i * 100 + 90), "text": f"讲解{i:02d}" + "填充" * 60}
        for i in range(1, 6)
    ]

    chunks = _build_chunks(slides, segments)
    joined = "\n\n".join(chunks)

    first_positions = [joined.index(f"讲解{i:02d}") for i in range(1, 6)]
    assert first_positions == sorted(first_positions), "续篇顺序被打乱"


def test_revisited_slide_opens_a_new_run() -> None:
    """老师翻回旧页再讲，必须在那页新的时刻另起一段，不能把后面的话拖回页首。"""
    slides = [
        {
            "slide_id": "slide_001",
            "segments": [
                {"start_sec": 0.0, "end_sec": 120.0},
                {"start_sec": 600.0, "end_sec": 700.0},
            ],
            "ocr_text": "第四页",
        },
        {"slide_id": "slide_002", "segments": [{"start_sec": 200.0, "end_sec": 300.0}], "ocr_text": "第五页"},
    ]
    segments = [
        {"start": 10.0, "end": 20.0, "text": "第一次讲这页"},
        {"start": 210.0, "end": 220.0, "text": "换了下一页"},
        {"start": 610.0, "end": 620.0, "text": "又翻回来讲这页"},
    ]

    chunks = _build_chunks(slides, segments)
    joined = "\n\n".join(chunks)

    assert _block_starts_sec(chunks) == [10, 210, 610]
    assert joined.index("第一次讲这页") < joined.index("换了下一页") < joined.index("又翻回来讲这页")
    assert "（回看）" in joined, "回看的那一段应当带标记，方便复习时区分"


def test_each_spoken_line_appears_exactly_once() -> None:
    """两页在屏时间有重叠时，同一句话也只许归给一段，不能两边都贴一遍。"""
    slides = [
        {"slide_id": "slide_001", "segments": [{"start_sec": 0.0, "end_sec": 300.0}], "ocr_text": "甲页"},
        {"slide_id": "slide_002", "segments": [{"start_sec": 250.0, "end_sec": 600.0}], "ocr_text": "乙页"},
    ]
    segments = [
        {"start": 10.0, "end": 20.0, "text": "第一句话"},
        {"start": 280.0, "end": 290.0, "text": "重叠区的第二句"},
        {"start": 400.0, "end": 410.0, "text": "第三句话"},
    ]

    joined = "\n\n".join(_build_chunks(slides, segments))

    assert joined.count("[00:10] 第一句话") == 1
    assert joined.count("[04:40] 重叠区的第二句") == 1
    assert joined.count("[06:40] 第三句话") == 1

