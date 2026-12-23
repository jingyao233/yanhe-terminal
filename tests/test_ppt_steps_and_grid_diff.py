"""Regression tests for grid diff, visual progressive builds, step archiving (Option B), and standby screen filter."""

from __future__ import annotations

from pathlib import Path

import cv2
import imagehash
import numpy as np
from PIL import Image

from yanhe_engine.pipeline.ppt_filter import (
    CanonicalSlide,
    GlobalSlideDeduplicator,
    SlideSegment,
    compute_grid_diff,
    evaluate_frame_is_ppt,
    normalize_ocr_tokens,
)


def _phash(bgr: np.ndarray) -> str:
    return str(imagehash.phash(Image.fromarray(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))))


def _blank_white(h: int = 720, w: int = 1280) -> np.ndarray:
    return np.full((h, w, 3), 255, dtype=np.uint8)


def test_grid_diff_detects_engineering_drawing_additions_even_when_text_unchanged() -> None:
    base = _blank_white()
    cv2.circle(base, (360, 420), 90, (0, 0, 0), 2)
    cv2.circle(base, (880, 420), 60, (0, 0, 0), 2)

    complete = base.copy()
    # Add auxiliary arcs, tangent line, and colored callouts with zero new OCR text.
    cv2.line(complete, (360, 330), (880, 360), (0, 0, 220), 3)
    cv2.ellipse(complete, (620, 240), (140, 80), 0, 20, 160, (200, 40, 40), 3)
    cv2.rectangle(complete, (120, 120), (500, 210), (30, 30, 30), 2)
    cv2.line(complete, (360, 420), (620, 240), (20, 120, 20), 2)

    gdiff = compute_grid_diff(base, complete)
    assert gdiff.has_significant_change is True
    assert gdiff.has_visual_addition is True
    assert gdiff.added_cells >= 2


def test_grid_diff_detects_occlusion_when_new_overlay_hides_old_content() -> None:
    old = _blank_white()
    cv2.rectangle(old, (100, 100), (600, 500), (40, 40, 40), -1)
    cv2.rectangle(old, (700, 150), (1100, 420), (60, 60, 60), 4)

    new = old.copy()
    # Simulate an opaque white callout box covering earlier content.
    cv2.rectangle(new, (100, 100), (600, 500), (255, 255, 255), -1)

    gdiff = compute_grid_diff(old, new)
    assert gdiff.has_occlusion is True
    assert gdiff.occluded_cells >= 2


def test_standby_schedule_screen_filtered_without_hurting_normal_slide() -> None:
    frame = _blank_white()
    cv2.rectangle(frame, (80, 80), (1200, 640), (30, 30, 30), 2)
    cv2.line(frame, (80, 200), (1200, 200), (30, 30, 30), 2)

    bad_ocr = "北京理工大学上课时间表\n教学小助手\n第一小节 08:00-08:45\n第二小节 08:50-09:35"
    res_bad = evaluate_frame_is_ppt(frame, bad_ocr)
    assert res_bad.is_ppt is False
    assert res_bad.reason == "standby_schedule_screen"

    good_ocr = "第二章 制图原理\n例题：作两圆的外公切线\n第一小节 投影法基础"
    res_good = evaluate_frame_is_ppt(frame, good_ocr)
    assert res_good.is_ppt is True


def test_refresh_and_merge_support_visual_only_steps_and_archive_history(tmp_path: Path) -> None:
    step1 = _blank_white()
    cv2.putText(step1, "Drawing", (60, 80), cv2.FONT_HERSHEY_SIMPLEX, 1.8, (0, 0, 0), 3)
    cv2.circle(step1, (360, 420), 90, (0, 0, 0), 3)

    step2 = step1.copy()
    cv2.circle(step2, (880, 420), 75, (0, 0, 0), 3)
    cv2.line(step2, (360, 330), (880, 345), (0, 0, 220), 4)
    cv2.rectangle(step2, (520, 180), (760, 300), (20, 100, 180), 4)

    p1 = tmp_path / "slide_001.png"
    p2 = tmp_path / "slide_002.png"
    p1.write_bytes(cv2.imencode(".png", step1)[1].tobytes())
    p2.write_bytes(cv2.imencode(".png", step2)[1].tobytes())

    dedup = GlobalSlideDeduplicator()
    ocr_same = "第二章 制图原理 几何作图 外公切线 示例"
    s1 = CanonicalSlide(
        slide_id="slide_001",
        image_path=p1,
        phash=_phash(step1),
        ocr_text=ocr_same,
        normalized_tokens=normalize_ocr_tokens(ocr_same),
        segments=[SlideSegment(10.0, 25.0)],
    )
    s2 = CanonicalSlide(
        slide_id="slide_002",
        image_path=p2,
        phash=_phash(step2),
        ocr_text=ocr_same,
        normalized_tokens=normalize_ocr_tokens(ocr_same),
        segments=[SlideSegment(26.0, 45.0)],
    )
    dedup.slides = [s1, s2]

    # Visual-only refresh must succeed even when text length delta is 0.
    gdiff = compute_grid_diff(step1, step2)
    assert dedup.is_progressive_step_of(s1, s2.phash, s2.ocr_text, grid_diff=gdiff) is True

    merged_cnt = dedup.merge_adjacent_progressive_slides()
    assert merged_cnt == 1
    assert len(dedup.slides) == 1
    final_slide = dedup.slides[0]
    assert len(final_slide.steps) == 1
    archived_path = tmp_path / str(final_slide.steps[0]["image"])
    assert archived_path.exists()
    # Final slide main image must be the more complete step2 image.
    assert final_slide.image_path.read_bytes() == cv2.imencode(".png", step2)[1].tobytes()
    # Archived step image must preserve step1.
    assert archived_path.read_bytes() == cv2.imencode(".png", step1)[1].tobytes()


def test_real_mechanical_slides_grid_diff_smoke() -> None:
    """When local client mechanical sessions exist, verify grid diff distinguishes real partial vs complete frames."""
    sess08 = Path(r"C:\Users\tang\AppData\Roaming\yanhe-terminal\download\2026-2027-1\机械工程基础I\第13周 星期三 第4大节\slides")
    p_a = sess08 / "slide_013.png"
    p_b = sess08 / "slide_015.png"
    if not (p_a.exists() and p_b.exists()):
        return
    a = cv2.imdecode(np.fromfile(str(p_a), dtype=np.uint8), cv2.IMREAD_COLOR)
    b = cv2.imdecode(np.fromfile(str(p_b), dtype=np.uint8), cv2.IMREAD_COLOR)
    assert a is not None and b is not None
    g = compute_grid_diff(a, b)
    assert g.has_significant_change is True
    assert g.has_visual_addition is True


def test_real_video_motion_rejects_low_entropy_white_ppt_animation(tmp_path: Path) -> None:
    """A 10-second white-background drawing animation must NOT be misclassified as an embedded video."""
    from yanhe_engine.pipeline.slide_extractor import _is_real_video_motion

    mp4 = tmp_path / "white_anim.mp4"
    writer = cv2.VideoWriter(str(mp4), cv2.VideoWriter_fourcc(*"mp4v"), 5.0, (640, 360))
    for i in range(50):  # 10s
        f = np.full((360, 640, 3), 255, dtype=np.uint8)
        cv2.line(f, (40, 60 + i * 4), (600, 60 + i * 4), (0, 0, 220), 8)
        writer.write(f)
    writer.release()

    assert _is_real_video_motion(mp4, 0.0, 10.0) is False


def test_upstream_grid_diff_catches_subtle_white_slide_formula_swap() -> None:
    """Two white-background slides sharing template with small formula swap must trigger upstream grid diff."""
    s1 = _blank_white()
    cv2.rectangle(s1, (60, 40), (1220, 680), (180, 180, 180), 2)
    cv2.putText(s1, "Chapter 2", (90, 110), cv2.FONT_HERSHEY_SIMPLEX, 1.4, (0, 0, 0), 3)
    cv2.putText(s1, "y = ax + b", (200, 340), cv2.FONT_HERSHEY_SIMPLEX, 1.6, (20, 20, 20), 3)

    s2 = s1.copy()
    # Replace only the small formula region on the white canvas
    cv2.rectangle(s2, (180, 260), (620, 380), (255, 255, 255), -1)
    cv2.putText(s2, "z = r*sin(t) + c", (200, 340), cv2.FONT_HERSHEY_SIMPLEX, 1.6, (0, 0, 180), 4)

    # Global 64x36 mean diff stays small on white slides, while 12x8 grid diff catches it cleanly.
    g1 = cv2.resize(cv2.cvtColor(s1, cv2.COLOR_BGR2GRAY), (64, 36))
    g2 = cv2.resize(cv2.cvtColor(s2, cv2.COLOR_BGR2GRAY), (64, 36))
    global_mean_diff = float(cv2.mean(cv2.absdiff(g1, g2))[0])
    assert global_mean_diff < 2.2

    gdiff = compute_grid_diff(s1, s2)
    assert gdiff.has_significant_change is True
    assert gdiff.changed_cells >= 2


def test_probe_dense_keyframes_uses_six_points_and_4s_threshold() -> None:
    import inspect
    from yanhe_engine.pipeline import video_frames

    sig = inspect.signature(video_frames._probe_dense_keyframes)
    assert sig.parameters["max_interval_sec"].default == 4.0
    src = inspect.getsource(video_frames._probe_dense_keyframes)
    assert "0.10, 0.25, 0.45, 0.65, 0.80, 0.92" in src
