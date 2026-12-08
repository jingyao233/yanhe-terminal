"""Tests for time-windowed PPT-to-ASR cross-verification correction."""

from __future__ import annotations

import json
from pathlib import Path

from yanhe_engine.kernel.config import LlmPolicyConfig
from yanhe_engine.pipeline.asr_cleanup import SlideAlignedCorrector
from yanhe_engine.pipeline.model_hub import UnifiedModelHub
from yanhe_engine.pipeline.note_synthesizer import build_slide_context
from yanhe_engine.pipeline.ppt_filter import extract_slide_terms


def test_extract_slide_terms_keeps_2char_domain_and_english_terms() -> None:
    ocr = "PowerPoint Preview\n线性代数\n矩阵的秩与特征值\nTransformer Self-Attention\n我们可以通过计算得到结论"
    terms = extract_slide_terms(ocr)
    assert "矩阵" in terms
    assert "特征值" in terms
    assert "Transformer" in terms
    assert "Self-Attention" in terms
    assert "通过" not in terms
    assert "计算" not in terms


def test_build_slide_context_preserves_multiple_revisit_windows(tmp_path: Path) -> None:
    idx_path = tmp_path / "slides_index.json"
    idx_path.write_text(
        json.dumps(
            {
                "slides": [
                    {
                        "slide_id": "slide_001",
                        "ocr_text": "矩阵分解与特征值",
                        "segments": [
                            {"start_sec": 10.0, "end_sec": 60.0},
                            {"start_sec": 1200.0, "end_sec": 1260.0},
                        ],
                    }
                ]
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    blocks = build_slide_context(idx_path)
    assert len(blocks) == 1
    assert blocks[0]["slide_id"] == "slide_001"
    assert blocks[0]["windows"] == [(10.0, 60.0), (1200.0, 1260.0)]
    assert "矩阵分解" in blocks[0]["terms"]


def test_slide_aligned_corrector_time_window_and_fuzzy_pinyin() -> None:
    contexts = [
        {
            "slide_id": "slide_001",
            "windows": [(10.0, 80.0)],
            "terms": ["矩阵", "特征值", "梯度下降", "线性回归"],
        },
        {
            "slide_id": "slide_002",
            "windows": [(200.0, 280.0)],
            "terms": ["卷积神经网络", "反向传播"],
        },
    ]
    corrector = SlideAlignedCorrector(contexts, padding_sec=20.0)

    # 1. Active window 2-char exact/fuzzy + 4-char retroflex/nasal fuzzy match
    fixed1, fixes1 = corrector.correct_segment(
        "今天我们来求这个举正的特真值，并且用T度下降来做现性回规。",
        start_sec=30.0,
        end_sec=40.0,
    )
    assert "矩阵" in fixed1
    assert "特征值" in fixed1
    assert "线性回归" in fixed1
    assert any(f["fixed"] == "矩阵" and "slide_001" in f["slide_ids"] for f in fixes1)

    # 2. Out-of-window isolation: slide_002 terms must NOT fire at t=35s
    fixed2, fixes2 = corrector.correct_segment(
        "老师刚才提到反向传波的问题。",
        start_sec=35.0,
        end_sec=40.0,
    )
    assert fixed2 == "老师刚才提到反向传波的问题。"
    assert fixes2 == []

    # 3. Same phrase inside slide_002 window DOES get fixed
    fixed3, fixes3 = corrector.correct_segment(
        "这里面最核心的是反向传波算法。",
        start_sec=220.0,
        end_sec=230.0,
    )
    assert "反向传播" in fixed3
    assert any(f["slide_ids"] == ["slide_002"] for f in fixes3)

    # 4. Everyday 2-char safeguard: "公式" must never be overwritten even if "攻势" is a slide term
    guard_corrector = SlideAlignedCorrector(
        [{"slide_id": "s1", "windows": [(0.0, 100.0)], "terms": ["攻势"]}],
    )
    fixed4, fixes4 = guard_corrector.correct_segment("下面看这个公式的推导。", 10.0, 15.0)
    assert fixed4 == "下面看这个公式的推导。"
    assert fixes4 == []


def test_model_hub_slide_context_uses_exact_windows_and_alignment_hints() -> None:
    blocks = [
        {
            "slide_id": "slide_001",
            "start": 10.0,
            "end": 1200.0,
            "windows": [(10.0, 40.0), (1180.0, 1200.0)],
            "text": "矩阵分解与特征值",
            "terms": ["矩阵", "特征值", "Eigenvalue"],
        },
        {
            "slide_id": "slide_002",
            "start": 500.0,
            "end": 560.0,
            "windows": [(500.0, 560.0)],
            "text": "注意力机制与 Transformer",
            "terms": ["注意力机制", "Transformer"],
        },
    ]
    # Window at 510..540s should match slide_002 ONLY (even though slide_001 spans 10..1200 overall)
    ctx = UnifiedModelHub._slide_context(blocks, [{"start": 510.0, "end": 540.0, "text": "test"}])
    assert "slide_002" in ctx
    assert "Transformer" in ctx
    assert "slide_001" not in ctx

    hints = UnifiedModelHub._window_alignment_hints(
        [
            {"ppt_aligned_fixes": [{"orig": "举正", "fixed": "矩阵", "slide_ids": ["slide_001"]}]},
            {"ppt_aligned_fixes": [{"orig": "举正", "fixed": "矩阵", "slide_ids": ["slide_001"]}]},
        ]
    )
    assert hints == "举正->矩阵(slide_001)"
    assert isinstance(UnifiedModelHub(LlmPolicyConfig(), ""), UnifiedModelHub)
