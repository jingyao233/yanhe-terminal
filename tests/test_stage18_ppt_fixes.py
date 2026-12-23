"""阶段 18 专项单元测试：PPT 去重防假回看、静态高彩图不误切视频、编辑态拦截与任务栏先测。"""

from __future__ import annotations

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
    SlideSegment,
    _has_windows_taskbar,
    crop_black_borders,
    evaluate_frame_is_ppt,
    has_taskbar_non_ppt_evidence,
    normalize_ocr_tokens,
)
from yanhe_engine.pipeline.slide_extractor import _merge_video_spans  # noqa: E402


def _white_slide_with_header() -> np.ndarray:
    img = np.full((360, 640, 3), 255, dtype=np.uint8)
    cv2.rectangle(img, (0, 0), (640, 56), (40, 80, 170), -1)
    cv2.putText(img, "Mechanical Engineering", (20, 38), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (255, 255, 255), 2)
    return img


def test_same_template_different_text_not_merged_as_revisit(tmp_path: Path) -> None:
    """同模板不同文字的两页哪怕 phash 完全一致，也绝不能合并为假回看。"""
    dedup = GlobalSlideDeduplicator(phash_threshold=8, text_jaccard_threshold=0.72)
    phash = str(imagehash.phash(Image.fromarray(cv2.cvtColor(_white_slide_with_header(), cv2.COLOR_BGR2RGB))))

    s1, is_new1 = dedup.register_observation(
        phash_str=phash,
        ocr_text="第四章 表面粗糙度 参数 Ra Rz Ry 定义与测量",
        image_path=tmp_path / "slide_001.png",
        start_sec=10.0,
        end_sec=30.0,
    )
    s2, is_new2 = dedup.register_observation(
        phash_str=phash,
        ocr_text="第五章 滚动轴承 寿命计算 动载荷 疲劳失效",
        image_path=tmp_path / "slide_002.png",
        start_sec=35.0,
        end_sec=55.0,
    )
    assert is_new1 is True
    assert is_new2 is True
    assert s1.slide_id != s2.slide_id


def test_static_photo_slide_with_white_margins_not_misclassified_as_video() -> None:
    """四周有白底留白的彩色实验图 PPT，文字少时也不应被判为播放视频帧。"""
    img = np.full((360, 640, 3), 250, dtype=np.uint8)
    rng = np.random.default_rng(42)
    photo = rng.integers(0, 255, size=(200, 320, 3), dtype=np.uint8)
    img[80:280, 160:480] = photo
    ev = evaluate_frame_is_ppt(img, ocr_text="Fig 1", enable_filter=True)
    assert ev.is_ppt is True


def test_office_wps_editor_chrome_is_blocked() -> None:
    """WPS / PowerPoint 编辑态窗口（工具栏 + 备注栏）应被拦截。"""
    img = _white_slide_with_header()
    cv2.putText(img, "Slide body content", (40, 160), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (20, 20, 20), 2)
    editor_ocr = "\n".join([
        "WPS 演示",
        "文件",
        "开始",
        "插入",
        "设计",
        "切换",
        "动画",
        "幻灯片放映",
        "第 36 页 / 共 112 页",
        "单击此处添加备注",
    ])
    ev = evaluate_frame_is_ppt(img, ocr_text=editor_ocr, enable_filter=True)
    assert ev.is_ppt is False
    assert ev.reason == "office_editor_chrome"


def test_taskbar_detected_before_crop_black_borders() -> None:
    """底部深色任务栏在 crop_black_borders 前必须被检出。"""
    img = np.full((360, 640, 3), 235, dtype=np.uint8)
    # 模拟底部 ~5.5% 深色 Windows 任务栏
    img[340:, :] = (12, 12, 12)
    assert _has_windows_taskbar(img) is True
    cropped = crop_black_borders(img)
    assert cropped.shape[0] < img.shape[0]
    assert has_taskbar_non_ppt_evidence(True, "此电脑 C:\\Users\\test") is True


def test_refresh_slide_text_accepts_small_formula_addition() -> None:
    """补拍新增 >= 8 字（即使不到 15%）也应允许更新，而只多 2 字仍拒绝。"""
    base = "第四章工程图 表面结构标注 参数要求及说明"
    slide = CanonicalSlide(
        slide_id="slide_088",
        image_path=Path("slide_088.png"),
        phash="0000000000000000",
        ocr_text=base,
        normalized_tokens=normalize_ocr_tokens(base),
    )
    dedup = GlobalSlideDeduplicator()
    assert dedup.refresh_slide_text(slide, ocr_text=base + "Ra") is False
    assert dedup.refresh_slide_text(slide, ocr_text=base + " Ra=0.012um 优选值") is True


def test_browser_video_window_is_blocked_with_ocr_typos() -> None:
    """非全屏浏览器播放视频页（即使域名被 OCR 认错）应被通用规则拦截。"""
    img = _white_slide_with_header()
    ocr = "\n".join([
        "bilibll.com/video/BV1gU4y1N7zY/?vd_source=3747e58a6385f49483923f4b4cfa5453&spm_id_from=333.788",
        "网址收藏 DeepL SpeedTest",
        "14:40",
        "2026/12/17",
    ])
    ev = evaluate_frame_is_ppt(img, ocr_text=ocr, enable_filter=True)
    assert ev.is_ppt is False
    assert ev.reason == "browser_or_web_chrome"


def test_generic_video_browser_without_bilibili_is_blocked() -> None:
    """换成其他视频网站（如 YouTube / 通用网址参数+任务栏时钟）同样应拦截。"""
    img = _white_slide_with_header()
    ocr = "\n".join([
        "https://example.org/lesson?player=html5&t=120",
        "10:25",
        "2026/12/21",
    ])
    ev = evaluate_frame_is_ppt(img, ocr_text=ocr, enable_filter=True)
    assert ev.is_ppt is False
    assert ev.reason == "browser_or_web_chrome"


def test_ppt_slide_with_plain_reference_url_is_kept() -> None:
    """正常 PPT 正文里带一条论文参考链接，不应被误判为浏览器网页。"""
    img = _white_slide_with_header()
    ocr = "\n".join([
        "第三章 参考文献",
        "Vaswani et al., Attention Is All You Need",
        "https://arxiv.org/abs/1706.03762",
        "北京理工大学",
        "24",
    ])
    ev = evaluate_frame_is_ppt(img, ocr_text=ocr, enable_filter=True)
    assert ev.is_ppt is True


def test_merge_video_spans_bridges_non_ppt_gap_and_splits_on_real_slide() -> None:
    """中间无真实 PPT 的多段视频应合并，并挂到前一张真 PPT；中间有真 PPT 则严格分开。"""
    slides = [
        CanonicalSlide(
            slide_id="slide_040",
            image_path=Path("slide_040.png"),
            phash="0000000000000000",
            ocr_text="电池组装流程",
            normalized_tokens=normalize_ocr_tokens("电池组装流程"),
            segments=[SlideSegment(start_sec=4846.6, end_sec=4859.6)],
        ),
        CanonicalSlide(
            slide_id="slide_041",
            image_path=Path("slide_041.png"),
            phash="1111111111111111",
            ocr_text="下一节讲解",
            normalized_tokens=normalize_ocr_tokens("下一节讲解"),
            segments=[SlideSegment(start_sec=5100.0, end_sec=5150.0)],
        ),
    ]
    raw_spans = [
        {"start_sec": 4883.62, "end_sec": 4901.66, "after_slide_id": "fake_44"},
        {"start_sec": 4916.64, "end_sec": 4928.63, "after_slide_id": "fake_49"},
        {"start_sec": 4955.64, "end_sec": 5063.63, "after_slide_id": "fake_66"},
        {"start_sec": 5160.0, "end_sec": 5190.0, "after_slide_id": "slide_041"},
    ]
    merged = _merge_video_spans(raw_spans, slides=slides, duration_sec=5937.0)
    assert len(merged) == 2
    assert merged[0]["start_sec"] == 4883.62
    assert merged[0]["end_sec"] == 5063.63
    assert merged[0]["after_slide_id"] == "slide_040"
    assert merged[1]["start_sec"] == 5160.0
    assert merged[1]["end_sec"] == 5190.0
    assert merged[1]["after_slide_id"] == "slide_041"
