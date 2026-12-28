"""Batch 2 regression tests: step archiving monotonic seq, segment ordering, and video fragment pruning."""

from __future__ import annotations

from pathlib import Path

from yanhe_engine.pipeline.ppt_filter import (
    CanonicalSlide,
    GlobalSlideDeduplicator,
    SlideSegment,
    _merge_slide_segments,
    normalize_ocr_tokens,
)


def _make_slide(tmp_path: Path, slide_id: str, start: float, end: float, text: str = "测试页") -> CanonicalSlide:
    img = tmp_path / f"{slide_id}.png"
    img.write_bytes(f"img-{slide_id}".encode("utf-8"))
    return CanonicalSlide(
        slide_id=slide_id,
        image_path=img,
        phash="0000000000000000",
        ocr_text=text,
        normalized_tokens=normalize_ocr_tokens(text),
        segments=[SlideSegment(start_sec=start, end_sec=end)],
    )


def test_archive_step_image_monotonic_seq_and_labels(tmp_path: Path) -> None:
    dedup = GlobalSlideDeduplicator()
    slide = _make_slide(tmp_path, "slide_014", 10.0, 20.0)

    # Archive 10 distinct steps with max_steps=6 (previously broke at s07 repeated 5x)
    for i in range(1, 11):
        dedup.archive_step_image(
            slide,
            step_bytes=f"distinct-frame-{i}".encode("utf-8"),
            start_sec=10.0 + i,
            end_sec=11.0 + i,
            max_steps=6,
        )

    assert len(slide.steps) == 6
    imgs = [str(s["image"]) for s in slide.steps]
    labels = [str(s["label"]) for s in slide.steps]
    assert len(set(imgs)) == 6, f"Duplicate step paths found: {imgs}"
    assert labels == ["步 1", "步 2", "步 3", "步 4", "步 5", "步 6"]
    assert imgs[0].endswith("_s01.png")
    assert imgs[-1].endswith("_s10.png")
    for rel in imgs:
        assert (tmp_path / rel).exists()


def test_archive_step_image_skips_duplicate_bytes(tmp_path: Path) -> None:
    dedup = GlobalSlideDeduplicator()
    slide = _make_slide(tmp_path, "slide_001", 0.0, 5.0)
    assert dedup.archive_step_image(slide, step_bytes=b"same-image-bytes") is not None
    assert dedup.archive_step_image(slide, step_bytes=b"same-image-bytes") is None
    assert len(slide.steps) == 1


def test_merge_slide_segments_keeps_first_appearance() -> None:
    segs = [
        SlideSegment(start_sec=480.0, end_sec=482.0),  # first appearance (2s < min_revisit_sec=3.0)
        SlideSegment(start_sec=500.0, end_sec=501.0),  # short glitch revisit (1s) -> drop
        SlideSegment(start_sec=573.0, end_sec=578.0),  # real revisit (5s) -> keep
    ]
    merged = _merge_slide_segments(segs, gap_sec=4.0, min_revisit_sec=3.0)
    assert len(merged) == 2
    assert merged[0].start_sec == 480.0
    assert merged[1].start_sec == 573.0


def test_prune_video_fragment_slides_protects_host_and_revisits(tmp_path: Path) -> None:
    dedup = GlobalSlideDeduplicator()
    host = _make_slide(tmp_path, "slide_001", 540.0, 565.0, "汽车动力传动流程")
    frag1 = _make_slide(tmp_path, "slide_002", 568.0, 571.0, "膜片弹簧按压时会向上翘起")
    frag2 = _make_slide(tmp_path, "slide_003", 580.0, 584.0, "动力就从发动机断开了")
    revisited = _make_slide(tmp_path, "slide_004", 590.0, 593.0, "回看的重要公式页")
    revisited.segments.append(SlideSegment(start_sec=900.0, end_sec=930.0))
    after = _make_slide(tmp_path, "slide_005", 665.0, 720.0, "下一页正文")

    dedup.slides = [host, frag1, frag2, revisited, after]
    removed = dedup.prune_video_fragment_slides([{"start_sec": 560.0, "end_sec": 660.0}])

    assert removed == 2
    kept_texts = [s.ocr_text for s in dedup.slides]
    assert kept_texts == ["汽车动力传动流程", "回看的重要公式页", "下一页正文"]
    assert [s.slide_id for s in dedup.slides] == ["slide_001", "slide_002", "slide_003"]
