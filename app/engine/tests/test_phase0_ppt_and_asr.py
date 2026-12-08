"""Tests for Phase 0 PPT filtering (C02), revisit dedup (C03), hotword filtering (D06), and ASR cleanup (D02/D03)."""

from pathlib import Path

import numpy as np

from yanhe_engine.pipeline.asr_cleanup import HomophoneCorrector, clean_asr_text
from yanhe_engine.pipeline.ppt_filter import (
    GlobalSlideDeduplicator,
    evaluate_frame_is_ppt,
    filter_clean_hotwords,
)


def _make_fake_slide(seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    img = np.full((360, 640, 3), 245, dtype=np.uint8)
    # Draw distinct geometric blocks so pHash differs across different seeds
    for i in range(6):
        x1 = int(rng.integers(20, 480))
        y1 = int(rng.integers(20, 260))
        color = (int(rng.integers(10, 180)), int(rng.integers(10, 180)), int(rng.integers(10, 180)))
        img[y1 : y1 + 45, x1 : x1 + 110] = color
    return img


def test_non_ppt_explorer_and_blank_filtered() -> None:
    blank = np.zeros((360, 640, 3), dtype=np.uint8)
    res_blank = evaluate_frame_is_ppt(blank, "")
    assert not res_blank.is_ppt
    assert res_blank.reason == "blank_or_solid_frame"

    slide_img = _make_fake_slide(42)
    explorer_ocr = "此电脑 回收站 修改日期 2026/12/01 14:22 文件大小 12.4 MB C:\\Users\\tang"
    res_exp = evaluate_frame_is_ppt(slide_img, explorer_ocr)
    assert not res_exp.is_ppt
    assert res_exp.reason == "desktop_or_explorer_ocr"

    ppt_ocr = "第一章 行列式与矩阵 1.1 二阶与三阶行列式 克拉默法则"
    res_ppt = evaluate_frame_is_ppt(slide_img, ppt_ocr)
    assert res_ppt.is_ppt


def test_global_slide_revisit_dedup(tmp_path: Path) -> None:
    dedup = GlobalSlideDeduplicator(phash_threshold=8)
    img1 = _make_fake_slide(101)
    img2 = _make_fake_slide(202)
    eval1 = evaluate_frame_is_ppt(img1, "线性代数 第一讲 行列式定义")
    eval2 = evaluate_frame_is_ppt(img2, "线性代数 第二节 余子式与代数余子式")

    s1, is_new1 = dedup.register_observation(
        phash_str=eval1.phash,
        ocr_text="线性代数 第一讲 行列式定义",
        image_path=tmp_path / "slide_001.png",
        start_sec=0.0,
        end_sec=120.0,
    )
    assert is_new1 is True

    s2, is_new2 = dedup.register_observation(
        phash_str=eval2.phash,
        ocr_text="线性代数 第二节 余子式与代数余子式",
        image_path=tmp_path / "slide_002.png",
        start_sec=120.0,
        end_sec=240.0,
    )
    assert is_new2 is True
    assert s2.slide_id != s1.slide_id

    # Teacher switches back to Slide 001 at 300s after desktop detour
    s1_revisit, is_new_revisit = dedup.register_observation(
        phash_str=eval1.phash,
        ocr_text="线性代数 第一讲 行列式定义",
        image_path=tmp_path / "slide_003.png",
        start_sec=300.0,
        end_sec=340.0,
    )
    assert is_new_revisit is False
    assert s1_revisit.slide_id == s1.slide_id
    assert len(s1_revisit.segments) == 2


def test_hotword_filter_drops_system_noise() -> None:
    words = filter_clean_hotwords(
        ["此文件 12.4MB C:\\Windows 行列式 特征值 克拉默法则 Adobe PDF"]
    )
    assert "行列式" in words
    assert "特征值" in words
    assert "12.4MB" not in words
    assert "Adobe" not in words


def test_asr_cleanup_and_homophone_fix() -> None:
    raw = "<|zh|><|NEUTRAL|>今天我们讲行列室😊和初等地震😷，う再看矩阵的转制ちか。"
    cleaned = clean_asr_text(raw)
    assert "😊" not in cleaned
    assert "😷" not in cleaned
    assert "う" not in cleaned
    assert "ちか" not in cleaned
    assert "<|zh|>" not in cleaned

    corrector = HomophoneCorrector.load_with_builtin()
    fixed, pairs = corrector.apply(cleaned)
    assert "行列式" in fixed
    assert "初等矩阵" in fixed
    assert "转置" in fixed
    assert len(pairs) == 3
