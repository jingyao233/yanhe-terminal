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
    _has_windows_taskbar,
    crop_black_borders,
    evaluate_frame_is_ppt,
    has_taskbar_non_ppt_evidence,
    normalize_ocr_tokens,
)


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
