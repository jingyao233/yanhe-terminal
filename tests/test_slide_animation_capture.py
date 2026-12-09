"""PPT 分步动画补拍。

真实事故：第 33 页的表格是后来点出来的，引擎截屏时页面只有标题，表格一个字没进来；
此后表格出现，引擎却认为“画面没变”，永远不再补拍。原因是判断“变没变”用的是
64x36 缩略图平均差（门槛 3.5）+ 8x8 指纹（门槛 >4），细线表格在它眼里等于没动。
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import cv2
import imagehash
import numpy as np
from PIL import Image

ENGINE_SRC = Path(__file__).resolve().parents[1] / "app" / "engine" / "src"
if str(ENGINE_SRC) not in sys.path:
    sys.path.insert(0, str(ENGINE_SRC))

from yanhe_engine.pipeline.ppt_filter import (  # noqa: E402
    CanonicalSlide,
    GlobalSlideDeduplicator,
    normalize_ocr_tokens,
)
from yanhe_engine.pipeline.slide_extractor import (  # noqa: E402
    _PAGE_DRIFT_SIZE,
    _PAGE_DRIFT_THRESHOLD,
)

_BASE_OCR = "第四章工程图 公差表面结构标注 三项高度参数"
_RICHER_OCR = _BASE_OCR + " 优选值 0.012 0.025 0.05 0.1 0.2 0.4 0.8 1.6 3.2 6.3 12.5 25 50 90"


def _synthetic_page(with_table: bool) -> np.ndarray:
    """一块课件页：上方标题条 + 三行正文；with_table=True 时中部多一张细线表格。"""
    img = np.full((720, 960, 3), 255, np.uint8)
    cv2.rectangle(img, (0, 0), (960, 80), (60, 60, 200), -1)
    cv2.putText(img, "Chapter 4 Engineering Drawing", (30, 52), cv2.FONT_HERSHEY_SIMPLEX, 1.0, (255, 255, 255), 2)
    for i in range(3):
        cv2.putText(img, "paragraph line text", (60, 150 + i * 34), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (40, 40, 40), 1)
    if with_table:
        x0, y0, x1, y1 = 120, 300, 840, 620
        rows, cols = 7, 5
        for r in range(rows + 1):
            y = y0 + (y1 - y0) * r // rows
            cv2.line(img, (x0, y), (x1, y), (30, 30, 30), 1)
        for c in range(cols + 1):
            x = x0 + (x1 - x0) * c // cols
            cv2.line(img, (x, y0), (x, y1), (30, 30, 30), 1)
        for r in range(rows):
            for c in range(cols):
                cv2.putText(
                    img,
                    "0.012",
                    (x0 + 8 + (x1 - x0) * c // cols, y0 + 22 + (y1 - y0) * r // rows),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.4,
                    (20, 20, 20),
                    1,
                )
    return img


def _coarse_metrics(before: np.ndarray, after: np.ndarray) -> tuple[float, int]:
    gray_before = cv2.resize(cv2.cvtColor(before, cv2.COLOR_BGR2GRAY), (64, 36))
    gray_after = cv2.resize(cv2.cvtColor(after, cv2.COLOR_BGR2GRAY), (64, 36))
    motion = float(cv2.mean(cv2.absdiff(gray_before, gray_after))[0])

    def dhash(gray: np.ndarray) -> int:
        small = cv2.resize(gray, (9, 8))
        bits = (small[:, 1:] > small[:, :-1]).flatten()
        return int(np.packbits(bits).view(np.uint64)[0])

    return motion, (dhash(gray_before) ^ dhash(gray_after)).bit_count()


def _fine_drift(before: np.ndarray, after: np.ndarray) -> float:
    gray_before = cv2.resize(cv2.cvtColor(before, cv2.COLOR_BGR2GRAY), _PAGE_DRIFT_SIZE)
    gray_after = cv2.resize(cv2.cvtColor(after, cv2.COLOR_BGR2GRAY), _PAGE_DRIFT_SIZE)
    return float(cv2.mean(cv2.absdiff(gray_before, gray_after))[0])


def test_fine_metric_sees_table_that_coarse_metric_misses() -> None:
    """细尺子必须看见“多出来的表格”，而旧的两把粗尺子看不见——这正是 33 页漏读的根因。"""
    blank_page = _synthetic_page(with_table=False)
    table_page = _synthetic_page(with_table=True)

    motion, dhash_distance = _coarse_metrics(blank_page, table_page)
    assert motion < 3.5, "旧缩略图尺子若也能看见，这个测试就失去意义"
    assert dhash_distance <= 4, "旧指纹尺子若也能看见，这个测试就失去意义"

    assert _fine_drift(blank_page, table_page) >= _PAGE_DRIFT_THRESHOLD


def _slide(ocr_text: str) -> CanonicalSlide:
    return CanonicalSlide(
        slide_id="slide_033",
        image_path=Path("slide_033.png"),
        phash=str(imagehash.phash(Image.new("RGB", (32, 32), "white"))),
        ocr_text=ocr_text,
        normalized_tokens=normalize_ocr_tokens(ocr_text),
    )


def test_refresh_accepts_a_richer_capture_of_the_same_page() -> None:
    """同一页补拍到更完整的文字时，文字和图片指纹都要更新。"""
    slide = _slide(_BASE_OCR)

    assert not slide.ocr_text.endswith("90")
    updated = GlobalSlideDeduplicator().refresh_slide_text(
        slide, ocr_text=_RICHER_OCR, phash_str="ffffffffffffffff"
    )

    assert updated is True
    assert "优选值" in slide.ocr_text
    assert slide.phash == "ffffffffffffffff"
    assert "优选值" in " ".join(slide.normalized_tokens)


def test_refresh_rejects_marginal_or_foreign_text() -> None:
    """只多一两个字符不动；辨认结果完全不像同一页也不动。"""
    dedup = GlobalSlideDeduplicator()

    same_slide = _slide(_BASE_OCR)
    assert dedup.refresh_slide_text(same_slide, ocr_text=_BASE_OCR + "Ra") is False
    assert same_slide.ocr_text == _BASE_OCR

    foreign = _slide(_BASE_OCR)
    assert (
        dedup.refresh_slide_text(
            foreign,
            ocr_text="第五章 原动机 电机 传动比 效率 转矩 转速 功率 载荷 工况 余量系数 机械特性",
        )
        is False
    )
    assert foreign.ocr_text == _BASE_OCR


def _has_table(frame: np.ndarray) -> bool:
    """判断这一帧里有没有表格：看中部区域的暗像素比例。"""
    region = cv2.cvtColor(frame[300:620, 120:840], cv2.COLOR_BGR2GRAY)
    return float(np.mean(region < 90)) > 0.01


def test_pipeline_refreshes_slide_when_animation_reveals_table(tmp_path, monkeypatch) -> None:
    """端到端：同一页动画播完露出表格后，抽取阶段必须补拍并把文字换掉（不是新增一页）。"""
    from yanhe_engine.kernel.cache import StageCache
    from yanhe_engine.kernel.config import AppConfig
    from yanhe_engine.kernel.storage import LocalStore
    from yanhe_engine.pipeline import slide_extractor
    from yanhe_engine.pipeline.ppt_filter import FrameEvaluation

    empty_page = _synthetic_page(with_table=False)
    table_page = _synthetic_page(with_table=True)
    # 0~5 秒只有正文，6 秒起露出表格；1 帧/秒
    frames = [empty_page.copy() for _ in range(6)] + [table_page.copy() for _ in range(6)]

    def fake_stream(**_kwargs):
        def gen():
            for idx, frame in enumerate(frames):
                yield float(idx), frame

        return gen(), float(len(frames))

    def fake_ocr(bgr: np.ndarray, _use_gpu: bool) -> str:
        head = "Chapter 4 Engineering Drawing Surface structure of machined parts"
        return head + (" 0.012 0.025 0.05 0.1 0.2 0.4 0.8" if _has_table(bgr) else "")

    def fake_eval(bgr, ocr_text, *, enable_filter=True, phash_str=None):  # noqa: ANN001
        return FrameEvaluation(
            True,
            "valid_ppt",
            0.95,
            str(imagehash.phash(Image.fromarray(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)))),
            "",
        )

    monkeypatch.setattr(slide_extractor, "open_video_frame_stream", fake_stream)
    monkeypatch.setattr(slide_extractor, "_run_ocr_task", fake_ocr)
    monkeypatch.setattr(slide_extractor, "_resolve_ocr_worker_count", lambda _gpu: 1)
    monkeypatch.setattr(slide_extractor, "evaluate_frame_is_ppt", fake_eval)
    monkeypatch.setattr(slide_extractor, "is_visually_non_ppt", lambda _bgr: (False, "visual_ok"))

    paths = LocalStore(tmp_path / "download").session_paths("2026-2027-1", "合成课", "第1周 星期一 第1大节")
    index_path = paths.slides / "slides_index.json"
    result = slide_extractor.extract_slides_stage(
        video_path=tmp_path / "fake.mp4",
        session_paths=paths,
        cfg=AppConfig(),
        cache=StageCache(paths.cache),
        slide_fp="animation-refresh",
        slides_index_path=index_path,
        slides_ocr_path=paths.slides / "slides_ocr.md",
        emit=lambda *a, **kw: None,
    )

    payload = json.loads(index_path.read_text(encoding="utf-8"))
    slides = payload["slides"]
    assert result.unique_slides == 1, f"补拍不应该新增一页，实际 {len(slides)} 页"
    assert "0.012" in slides[0]["ocr_text"], "补拍后必须读到表格里的数字"
    assert slides[0]["segments"][-1]["end_sec"] >= 10.0, "补拍不能把这一页的在屏时间截断"

