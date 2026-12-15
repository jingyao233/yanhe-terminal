from __future__ import annotations

from pathlib import Path

from yanhe_engine.pipeline.ppt_filter import GlobalSlideDeduplicator


def test_register_merges_overlapping_and_micro_revisit_glitches(tmp_path: Path) -> None:
    dedup = GlobalSlideDeduplicator()
    p1 = tmp_path / "slide_001.png"
    p1.write_bytes(b"img1")
    ocr = "GAN 对抗网络 生成器 判别器 目标函数 原理讲解"
    phash = "0" * 16

    # 模拟主窗口内嵌 1 秒微抖动碎片 + 较远位置 1 秒假回看毛刺
    dedup.register_observation(image_path=p1, phash_str=phash, ocr_text=ocr, start_sec=0.0, end_sec=4.0)
    dedup.register_observation(image_path=p1, phash_str=phash, ocr_text=ocr, start_sec=12.0, end_sec=13.0)
    dedup.register_observation(image_path=p1, phash_str=phash, ocr_text=ocr, start_sec=24.0, end_sec=25.0)
    dedup.register_observation(image_path=p1, phash_str=phash, ocr_text=ocr, start_sec=5.0, end_sec=49.0)
    # 真正远处的 1.5 秒毛刺假回看
    dedup.register_observation(image_path=p1, phash_str=phash, ocr_text=ocr, start_sec=550.0, end_sec=551.5)

    dedup.merge_adjacent_progressive_slides()
    assert len(dedup.slides) == 1
    segs = dedup.slides[0].segments
    assert len(segs) == 1
    assert segs[0].start_sec == 0.0
    assert segs[0].end_sec == 49.0


def test_merge_adjacent_short_animation_flash(tmp_path: Path) -> None:
    dedup = GlobalSlideDeduplicator()
    p1 = tmp_path / "slide_001.png"
    p2 = tmp_path / "slide_002.png"
    p1.write_bytes(b"flash")
    p2.write_bytes(b"full")
    phash = "0" * 16

    # 第 1 页只闪了 1 秒（过渡动画帧），紧接着第 2 页停留 64 秒且文字高度相似（绕过 register_observation 直接模拟残余邻页）
    from yanhe_engine.pipeline.ppt_filter import CanonicalSlide, SlideSegment, normalize_ocr_tokens

    ocr1 = "自注意力机制 多头注意力 缩放点积 查询 键 值"
    ocr2 = "自注意力机制 多头注意力 缩放点积 查询 键 值 输出投影"
    dedup.slides = [
        CanonicalSlide(
            slide_id="slide_001",
            image_path=p1,
            phash="0" * 16,
            ocr_text=ocr1,
            normalized_tokens=normalize_ocr_tokens(ocr1),
            segments=[SlideSegment(start_sec=100.0, end_sec=101.0)],
        ),
        CanonicalSlide(
            slide_id="slide_002",
            image_path=p2,
            phash="0" * 15 + "f",
            ocr_text=ocr2,
            normalized_tokens=normalize_ocr_tokens(ocr2),
            segments=[SlideSegment(start_sec=101.2, end_sec=165.0)],
        ),
    ]

    removed = dedup.merge_adjacent_progressive_slides()
    assert removed == 1
    assert len(dedup.slides) == 1
    assert dedup.slides[0].segments[0].start_sec == 100.0
    assert dedup.slides[0].segments[0].end_sec == 165.0
