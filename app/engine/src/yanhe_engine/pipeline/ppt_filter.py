"""Non-PPT frame filtering (C02) and global revisit deduplication (C03)."""

from __future__ import annotations

import difflib
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable

import cv2
import imagehash
import numpy as np
from PIL import Image

_OCR_REFRESH_GROWTH = 1.10
_OCR_REFRESH_MIN_DELTA = 8
#: 同一页补拍时，新旧文字至少要有这么多重合，才认作“同一页更完整的画面”。
_OCR_REFRESH_MIN_SIMILARITY = 0.2

_EXPLORER_OR_DESKTOP_PATTERNS = [
    re.compile(r"(此电脑|回收站|控制面板|任务管理器|资源管理器|修改日期|创建日期|文件大小|文件夹|重新启动即可更新)"),
    re.compile(r"\b(?:Users|Administrator|Desktop|Program Files|AppData)\b"),
    re.compile(r"\b\d+(?:\.\d+)?\s*(?:KB|MB|GB)\b", re.IGNORECASE),
    re.compile(r"[A-Za-z]:\\[^\s]+"),
    re.compile(r"\b\d{4}[/-]\d{1,2}[/-]\d{1,2}\s+\d{1,2}:\d{2}\b"),
    re.compile(r"(?:Adobe\s*Acrobat|Microsoft\s*Edge|Google\s*Chrome|WPS\s*Office|微信|QQ)\b", re.IGNORECASE),
]

_EDITOR_STRONG_PATTERNS = [
    re.compile(r"(?:单击此处添加备注|点击此处添加备注|点击添加备注|单击此处添加标题)"),
    re.compile(r"(?:WPS\s*演示|PowerPoint\s*(?:Preview|演示文稿)?|幻灯片浏览|普通视图|阅读视图|备注页)"),
    re.compile(r"第\s*\d+\s*页\s*/\s*共\s*\d+\s*页"),
]

_EDITOR_RIBBON_TOKENS = {
    "文件", "开始", "插入", "绘图", "设计", "切换", "动画", "幻灯片放映",
    "审阅", "视图", "帮助", "工具", "特色应用", "新建幻灯片", "版式", "重置",
    "自动保存", "共享", "评论", "录制",
}

_NO_SIGNAL_PATTERNS = [
    re.compile(r"\bno\s*signal\b", re.IGNORECASE),
    re.compile(r"(?:无信号|信号丢失|输入不支持|input\s*not\s*supported|check\s*signal\s*cable|hdmi\s*\d*\s*no\s*signal)", re.IGNORECASE),
    re.compile(r"(?:正在关机|正在重启|请勿关闭计算机|shutting\s*down)", re.IGNORECASE),
]


@dataclass
class FrameEvaluation:
    is_ppt: bool
    reason: str
    score: float
    phash: str
    normalized_text: str


@dataclass
class SlideSegment:
    start_sec: float
    end_sec: float


@dataclass
class CanonicalSlide:
    slide_id: str
    image_path: Path
    phash: str
    ocr_text: str
    normalized_tokens: set[str]
    segments: list[SlideSegment] = field(default_factory=list)


_PPT_CHROME_NOISE_RE = re.compile(
    r"^(?:.*PowerPoint\s*Preview.*|.*WPS\s*演示.*|搜索|登录|文件|开始|插入|绘图|设计|切换|动画|幻灯片放映|审阅|视图|帮助|绘图设计切换|^[A-Za-z]{1,2})$",
    re.IGNORECASE,
)


def clean_ppt_ocr_text(text: str) -> str:
    """Strip Office/WPS window chrome and single-char UI artifacts from OCR text."""
    kept: list[str] = []
    for raw in (text or "").splitlines():
        ln = raw.strip()
        if not ln or _PPT_CHROME_NOISE_RE.match(ln):
            continue
        kept.append(ln)
    return "\n".join(kept)


def normalize_ocr_tokens(text: str) -> set[str]:
    """Normalize OCR text into comparable tokens for Jaccard matching."""
    cleaned = re.sub(r"[^\w\u4e00-\u9fff]+", " ", text.lower())
    return {tok for tok in cleaned.split() if len(tok) >= 2}


def jaccard_similarity(a: set[str], b: set[str]) -> float:
    if not a and not b:
        return 1.0
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def crop_black_borders(
    bgr: np.ndarray,
    *,
    threshold: int = 18,
    min_content_ratio: float = 0.52,
) -> np.ndarray:
    """Automatically crop black letterbox/pillarbox borders from a PPT frame."""
    if bgr is None or bgr.size == 0:
        return bgr
    h, w = bgr.shape[:2]
    if h < 120 or w < 160:
        return bgr

    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    row_active = np.percentile(gray, 92, axis=1) > threshold
    col_active = np.percentile(gray, 92, axis=0) > threshold

    ys = np.where(row_active)[0]
    xs = np.where(col_active)[0]
    if ys.size == 0 or xs.size == 0:
        return bgr

    y1, y2 = int(ys[0]), int(ys[-1]) + 1
    x1, x2 = int(xs[0]), int(xs[-1]) + 1

    if (y2 - y1) < h * min_content_ratio or (x2 - x1) < w * min_content_ratio:
        return bgr
    if y1 < 6 and (h - y2) < 6 and x1 < 6 and (w - x2) < 6:
        return bgr
    return bgr[y1:y2, x1:x2]


def _has_windows_taskbar(bgr: np.ndarray) -> bool:
    """Detect a typical Windows taskbar strip along the bottom ~5% of the screen."""
    h, w = bgr.shape[:2]
    if h < 200 or w < 300:
        return False
    strip = bgr[int(h * 0.945) :, :]
    gray = cv2.cvtColor(strip, cv2.COLOR_BGR2GRAY)
    # Taskbar usually has very low vertical variance in background + sharp small icons
    row_medians = np.median(gray, axis=1)
    uniformity = float(np.std(row_medians))
    # Also check if bottom strip is distinctly darker/flatter than the main canvas above it
    above = cv2.cvtColor(bgr[int(h * 0.85) : int(h * 0.93), :], cv2.COLOR_BGR2GRAY)
    brightness_gap = abs(float(np.mean(above)) - float(np.mean(gray)))
    return uniformity < 8.0 and brightness_gap > 25.0


def compute_color_entropy(bgr: np.ndarray) -> float:
    """Measure visual complexity via grayscale Shannon entropy (slides < ~5.8, natural video >= ~6.4)."""
    if bgr is None or bgr.size == 0:
        return 0.0
    small = cv2.resize(cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY), (160, 90))
    hist = cv2.calcHist([small], [0], None, [256], [0, 256]).flatten()
    total = float(hist.sum())
    if total <= 0:
        return 0.0
    probs = hist / total
    probs = probs[probs > 0]
    return float(-np.sum(probs * np.log2(probs)))


def is_visually_non_ppt(bgr: np.ndarray) -> tuple[bool, str]:
    """Fast pre-OCR OpenCV filter for black/solid frames, No Signal screens, and sparse desktops."""
    if bgr is None or bgr.size == 0:
        return True, "empty_frame"

    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    std_dev = float(np.std(gray))
    if std_dev < 6.5:
        return True, "blank_or_solid_frame"

    if float(np.mean(gray < 20)) >= 0.92:
        return True, "near_black_frame"

    small = cv2.resize(gray, (160, 90))
    hist = cv2.calcHist([small], [0], None, [16], [0, 256]).flatten()
    bg_ratio = float(hist.max()) / float(small.size)
    if bg_ratio >= 0.94 and std_dev < 18.0:
        return True, "dominant_solid_bg"

    edges = cv2.Canny(small, 60, 150)
    edge_density = float(np.count_nonzero(edges)) / float(edges.size)
    median_luma = float(np.median(small))
    mean_b, mean_g, mean_r = [float(x) for x in cv2.mean(bgr)[:3]]
    is_blue_screen = (mean_b - max(mean_g, mean_r)) > 35.0

    # No Signal / projector-off screens: dark or blue uniform background with tiny isolated text box
    if bg_ratio >= 0.80 and edge_density < 0.022 and (median_luma < 85.0 or is_blue_screen):
        return True, "no_signal_screen"

    # Sparse Windows desktop with bottom taskbar and low central text density
    if _has_windows_taskbar(bgr):
        center_edges = edges[10:75, 25:145]
        center_density = float(np.count_nonzero(center_edges)) / float(max(1, center_edges.size))
        if center_density < 0.028:
            return True, "windows_desktop_visual"

    return False, "visual_ok"


def has_taskbar_non_ppt_evidence(raw_taskbar: bool, ocr_text: str) -> bool:
    """Check whether a frame that had a Windows taskbar before border-cropping is non-PPT."""
    if not raw_taskbar:
        return False
    tokens = normalize_ocr_tokens(ocr_text)
    if len(tokens) < 4:
        return True
    for pattern in _EXPLORER_OR_DESKTOP_PATTERNS:
        if pattern.search(ocr_text or ""):
            return True
    return False


def _has_editor_chrome(ocr_text: str) -> bool:
    """Detect PowerPoint / WPS editor window chrome (ribbon + notes/status bar)."""
    if not ocr_text:
        return False
    strong_hits = sum(1 for p in _EDITOR_STRONG_PATTERNS if p.search(ocr_text))
    lines = [ln.strip() for ln in ocr_text.splitlines() if ln.strip()]
    ribbon_hits = 0
    for ln in lines[:12]:
        for tok in _EDITOR_RIBBON_TOKENS:
            if tok in ln and len(ln) <= 24:
                ribbon_hits += 1
                break
    if strong_hits >= 1 and (ribbon_hits >= 2 or strong_hits >= 2):
        return True
    if ribbon_hits >= 5:
        return True
    return False


def evaluate_frame_is_ppt(
    bgr: np.ndarray,
    ocr_text: str,
    *,
    enable_filter: bool = True,
    phash_str: str | None = None,
) -> FrameEvaluation:
    """Determine deterministically (A04) whether a video frame is an actual PPT slide."""
    if phash_str is None:
        pil_img = Image.fromarray(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))
        phash_str = str(imagehash.phash(pil_img))
    tokens = normalize_ocr_tokens(ocr_text)
    norm_text = " ".join(sorted(tokens))

    if not enable_filter:
        return FrameEvaluation(True, "filter_disabled", 1.0, phash_str, norm_text)

    taskbar_hit = _has_windows_taskbar(bgr)

    # 1. Fast OpenCV visual pre-check (blank, black, No Signal, sparse desktop)
    vis_bad, vis_reason = is_visually_non_ppt(bgr)
    if vis_bad:
        return FrameEvaluation(False, vis_reason, 0.05, phash_str, norm_text)

    # 2. OCR pattern match for No Signal / Shutdown screens
    for pattern in _NO_SIGNAL_PATTERNS:
        if pattern.search(ocr_text or ""):
            return FrameEvaluation(False, "no_signal_ocr", 0.08, phash_str, norm_text)

    # 3. OCR pattern match for Windows Explorer / Desktop / File list / Browser chrome
    hits = 0
    for pattern in _EXPLORER_OR_DESKTOP_PATTERNS:
        hits += len(pattern.findall(ocr_text))
    if hits >= 2:
        return FrameEvaluation(False, "desktop_or_explorer_ocr", 0.15, phash_str, norm_text)

    # 3.5 Office / WPS editor window chrome (toolbar + notes/status bar)
    if _has_editor_chrome(ocr_text):
        return FrameEvaluation(False, "office_editor_chrome", 0.18, phash_str, norm_text)

    # 4. Windows taskbar heuristic combined with any desktop/app chrome hit or sparse OCR
    if taskbar_hit and (hits >= 1 or len(tokens) < 4):
        return FrameEvaluation(False, "windows_taskbar_detected", 0.2, phash_str, norm_text)

    # 5. Embedded or full-screen video playback frame: high natural color entropy with no solid slide background & almost no text
    if len(tokens) < 4 and compute_color_entropy(bgr) >= 6.4:
        gray_small = cv2.resize(cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY), (160, 90))
        hist = cv2.calcHist([gray_small], [0], None, [16], [0, 256]).flatten()
        bg_ratio = float(hist.max()) / float(gray_small.size)
        # 静态实验图/示意图通常有纯色留白边或底色块(bg_ratio较高)；全屏自然视频帧色彩分散
        if bg_ratio < 0.28:
            return FrameEvaluation(False, "video_playback_frame", 0.12, phash_str, norm_text)

    return FrameEvaluation(True, "valid_ppt", 0.95, phash_str, norm_text)


def _merge_slide_segments(
    segments: list[SlideSegment],
    *,
    gap_sec: float = 4.0,
    min_revisit_sec: float = 0.0,
) -> list[SlideSegment]:
    """Merge overlapping or nearby slide segments and optionally prune short revisit glitches."""
    if not segments:
        return []
    ordered = sorted(segments, key=lambda s: (float(s.start_sec), float(s.end_sec)))
    merged: list[SlideSegment] = [
        SlideSegment(start_sec=float(ordered[0].start_sec), end_sec=float(ordered[0].end_sec))
    ]
    for seg in ordered[1:]:
        s0, e0 = float(seg.start_sec), float(seg.end_sec)
        if s0 <= merged[-1].end_sec + gap_sec:
            merged[-1].end_sec = max(merged[-1].end_sec, e0)
        else:
            merged.append(SlideSegment(start_sec=s0, end_sec=e0))
    if min_revisit_sec > 0.0 and len(merged) > 1:
        kept = [s for s in merged if (s.end_sec - s.start_sec) >= min_revisit_sec]
        if kept:
            return kept
        longest = max(merged, key=lambda s: s.end_sec - s.start_sec)
        return [longest]
    return merged


class GlobalSlideDeduplicator:
    """Prevents duplicate slides when teachers switch back and forth (C03)."""

    def __init__(
        self,
        *,
        phash_threshold: int = 8,
        text_jaccard_threshold: float = 0.72,
    ) -> None:
        self.phash_threshold = phash_threshold
        self.text_jaccard_threshold = text_jaccard_threshold
        self.slides: list[CanonicalSlide] = []

    def match_existing(self, phash_str: str, ocr_text: str) -> CanonicalSlide | None:
        target_hash = imagehash.hex_to_hash(phash_str)
        target_tokens = normalize_ocr_tokens(ocr_text)

        best_slide: CanonicalSlide | None = None
        best_score = -1.0
        for slide in self.slides:
            dist = target_hash - imagehash.hex_to_hash(slide.phash)
            both_have_text = len(target_tokens) >= 4 and len(slide.normalized_tokens) >= 4

            if both_have_text:
                sim = jaccard_similarity(target_tokens, slide.normalized_tokens)
                # 同模板不同内容的 PPT 哪怕 phash 很近，只要文字差别大也绝不合并（消灭假回看）
                if dist <= self.phash_threshold:
                    if sim >= self.text_jaccard_threshold or (dist <= 2 and sim >= 0.55):
                        score = sim * 100.0 - dist
                        if score > best_score:
                            best_score = score
                            best_slide = slide
                    continue
                if sim >= 0.85 and len(target_tokens) >= 6 and len(slide.normalized_tokens) >= 6:
                    score = sim * 100.0 - dist
                    if score > best_score:
                        best_score = score
                        best_slide = slide
                elif sim >= self.text_jaccard_threshold and dist <= self.phash_threshold + 6:
                    score = sim * 100.0 - dist
                    if score > best_score:
                        best_score = score
                        best_slide = slide
            else:
                # 少字纯图页：仅当双方都少字且视觉指纹极近时才合并
                if len(target_tokens) < 4 and len(slide.normalized_tokens) < 4:
                    if dist <= min(4, self.phash_threshold):
                        score = 50.0 - dist
                        if score > best_score:
                            best_score = score
                            best_slide = slide
        return best_slide

    def register_observation(
        self,
        *,
        phash_str: str,
        ocr_text: str,
        image_path: Path,
        start_sec: float,
        end_sec: float,
    ) -> tuple[CanonicalSlide, bool]:
        """Register a valid PPT observation; returns (slide, is_new)."""
        existing = self.match_existing(phash_str, ocr_text)
        if existing is not None:
            existing.segments.append(SlideSegment(start_sec=start_sec, end_sec=end_sec))
            existing.segments = _merge_slide_segments(existing.segments, gap_sec=4.0)
            return existing, False

        slide_id = f"slide_{len(self.slides) + 1:03d}"
        new_slide = CanonicalSlide(
            slide_id=slide_id,
            image_path=image_path,
            phash=phash_str,
            ocr_text=ocr_text,
            normalized_tokens=normalize_ocr_tokens(ocr_text),
            segments=[SlideSegment(start_sec=start_sec, end_sec=end_sec)],
        )
        self.slides.append(new_slide)
        return new_slide, True

    def refresh_slide_text(
        self,
        slide: CanonicalSlide,
        *,
        ocr_text: str,
        phash_str: str = "",
    ) -> bool:
        """Replace one page with a later, more complete capture of the SAME on-screen page.

        分步动画（表格、图注逐条出现）会让第一张截图只认到半页字。这里只在“新版明显更完整”
        时才覆盖，避免光标抖动或偶然多认一个符号把好内容换掉。
        """
        new_text = (ocr_text or "").strip()
        old_text = (slide.ocr_text or "").strip()
        if not new_text:
            return False
        delta = len(new_text) - len(old_text)
        if delta < 4:
            return False
        if len(new_text) < int(len(old_text) * _OCR_REFRESH_GROWTH) and delta < _OCR_REFRESH_MIN_DELTA:
            return False
        if old_text:
            similarity = jaccard_similarity(
                normalize_ocr_tokens(old_text), normalize_ocr_tokens(new_text)
            )
            if similarity < _OCR_REFRESH_MIN_SIMILARITY:
                return False
        slide.ocr_text = new_text
        slide.normalized_tokens = normalize_ocr_tokens(new_text)
        if phash_str:
            slide.phash = phash_str
        return True

    def is_progressive_step_of(
        self,
        prev_slide: CanonicalSlide,
        phash_str: str,
        ocr_text: str,
    ) -> bool:
        """True when the current frame is a progressive-build continuation of the immediately preceding slide."""
        old_tokens = prev_slide.normalized_tokens
        if len(old_tokens) < 4:
            return False
        new_tokens = normalize_ocr_tokens(ocr_text)
        if len(new_tokens) <= len(old_tokens):
            return False
        if (len(new_tokens) - len(old_tokens) < 2) and (len((ocr_text or "").strip()) < len((prev_slide.ocr_text or "").strip()) + 8):
            return False
        containment = len(old_tokens & new_tokens) / float(len(old_tokens))
        if containment < 0.80:
            return False
        try:
            dist = imagehash.hex_to_hash(phash_str) - imagehash.hex_to_hash(prev_slide.phash)
            if dist > 16:
                return False
        except Exception:
            pass
        return True

    def upgrade_progressive_slide(
        self,
        prev_slide: CanonicalSlide,
        *,
        phash_str: str,
        ocr_text: str,
        start_sec: float,
        end_sec: float,
    ) -> None:
        """Replace a partial build slide in-place with its more complete step while extending its timeline."""
        prev_slide.ocr_text = (ocr_text or "").strip()
        prev_slide.normalized_tokens = normalize_ocr_tokens(prev_slide.ocr_text)
        if phash_str:
            prev_slide.phash = phash_str
        prev_slide.segments.append(SlideSegment(start_sec=start_sec, end_sec=end_sec))
        prev_slide.segments = _merge_slide_segments(prev_slide.segments, gap_sec=4.0)

    def merge_adjacent_progressive_slides(self) -> int:
        """Post-pass: collapse any remaining adjacent progressive-build fragments into the final complete slide."""
        if len(self.slides) <= 1:
            for slide in self.slides:
                slide.segments = _merge_slide_segments(slide.segments, gap_sec=4.0, min_revisit_sec=3.0)
            return 0
        kept: list[CanonicalSlide] = [self.slides[0]]
        removed: list[CanonicalSlide] = []
        for cur in self.slides[1:]:
            prev = kept[-1]
            cur_end = cur.segments[-1].end_sec if cur.segments else 0.0
            cur_start = cur.segments[0].start_sec if cur.segments else cur_end
            prev_end = prev.segments[-1].end_sec if prev.segments else 0.0
            prev_dur = sum(max(0.0, s.end_sec - s.start_sec) for s in prev.segments)
            cur_dur = sum(max(0.0, s.end_sec - s.start_sec) for s in cur.segments)

            is_prog = (cur_start - prev_end <= 6.0) and self.is_progressive_step_of(
                prev, cur.phash, cur.ocr_text
            )
            is_short_anim_pair = False
            keep_prev_visual = False
            if not is_prog and (cur_start - prev_end <= 4.0) and min(prev_dur, cur_dur) < 4.0:
                t1 = " ".join((prev.ocr_text or "").split())[:300]
                t2 = " ".join((cur.ocr_text or "").split())[:300]
                if t1 and t2 and difflib.SequenceMatcher(None, t1, t2).ratio() >= 0.80:
                    phash_ok = True
                    try:
                        if prev.phash and cur.phash:
                            phash_ok = (imagehash.hex_to_hash(cur.phash) - imagehash.hex_to_hash(prev.phash)) <= 16
                    except Exception:
                        pass
                    if phash_ok:
                        is_short_anim_pair = True
                        keep_prev_visual = prev_dur >= cur_dur

            if is_prog or is_short_anim_pair:
                if not keep_prev_visual:
                    # 用完整版/长驻版截图覆盖，并更新文字与指纹
                    try:
                        if cur.image_path.exists() and cur.image_path != prev.image_path:
                            prev.image_path.write_bytes(cur.image_path.read_bytes())
                    except Exception:
                        pass
                    prev.ocr_text = cur.ocr_text
                    prev.normalized_tokens = cur.normalized_tokens
                    prev.phash = cur.phash
                prev.segments.extend(
                    SlideSegment(start_sec=seg.start_sec, end_sec=seg.end_sec) for seg in cur.segments
                )
                prev.segments = _merge_slide_segments(prev.segments, gap_sec=4.0)
                removed.append(cur)
            else:
                kept.append(cur)

        for slide in kept:
            slide.segments = _merge_slide_segments(slide.segments, gap_sec=4.0, min_revisit_sec=3.0)

        if not removed:
            return 0
        for slide in removed:
            try:
                if slide.image_path.exists():
                    slide.image_path.unlink()
            except Exception:
                pass
        for idx, slide in enumerate(kept, start=1):
            new_id = f"slide_{idx:03d}"
            new_path = slide.image_path.parent / f"{new_id}.png"
            if slide.image_path != new_path and slide.image_path.exists():
                try:
                    slide.image_path.replace(new_path)
                except Exception:
                    new_path = slide.image_path
            slide.slide_id = new_id
            slide.image_path = new_path
        self.slides = kept
        return len(removed)

    def prune_transient_slides(self, min_duration_sec: float = 1.2) -> int:
        """Remove short-lived blank/transition flash slides while keeping text-bearing slides."""
        if len(self.slides) <= 1:
            for slide in self.slides:
                slide.segments = _merge_slide_segments(slide.segments, gap_sec=4.0, min_revisit_sec=3.0)
            return 0
        kept: list[CanonicalSlide] = []
        removed: list[CanonicalSlide] = []
        for slide in self.slides:
            total_dur = sum(max(0.0, seg.end_sec - seg.start_sec) for seg in slide.segments)
            if total_dur >= min_duration_sec or len(slide.normalized_tokens) >= 4:
                kept.append(slide)
            else:
                removed.append(slide)
        if not kept or not removed:
            return 0

        for slide in removed:
            try:
                if slide.image_path.exists():
                    slide.image_path.unlink()
            except Exception:
                pass

        for idx, slide in enumerate(kept, start=1):
            new_id = f"slide_{idx:03d}"
            new_path = slide.image_path.parent / f"{new_id}.png"
            if slide.image_path != new_path and slide.image_path.exists():
                try:
                    slide.image_path.replace(new_path)
                except Exception:
                    new_path = slide.image_path
            slide.slide_id = new_id
            slide.image_path = new_path

        self.slides = kept
        return len(removed)


_HOTWORD_STOPLIST = {
    "文件", "桌面", "此电脑", "回收站", "重新启动", "即可更新", "重新启动即可更新",
    "北京理工大学", "理学院", "数学系", "学院", "大学", "本科生", "课程",
    "第一章", "第二章", "第三章", "第四章", "第五章", "第六章",
    "第一节", "第二节", "第三节", "第四节", "引理", "定理", "推论", "证明", "例题", "习题", "思考",
    "例如", "因此", "所以", "由此", "其中", "那么", "如果", "满足", "任意", "有限次", "一个", "两个",
    "users", "administrator", "desktop", "windows", "explorer", "adobe", "pdf", "ppt", "pptx",
    "docx", "exe", "edu", "bit", "beijinginstitute", "oftechnology", "cramer",
    "beijing", "institute", "technology", "编辑", "视图", "窗口", "帮助", "登录", "工具", "注释",
    "可以", "需要", "使用", "通过", "进行", "分析", "方法", "问题", "结果", "过程",
    "概念", "定义", "性质", "公式", "计算", "得到", "因为", "如下", "如图", "所示",
    "下面", "我们", "你们", "大家", "什么", "怎么", "为什么", "已经", "没有", "不是",
}

_TERM_SUFFIX_RE = re.compile(
    r"(?:式|阵|量|组|换|性|率|值|度|理|则|法|积|和|差|商|根|解|域|核|秩|维|空间|方程|函数|矩阵|向量|变换|积分|导数|极限|分布|概率|算法|结构|系统|模型)$"
)


def extract_slide_terms(ocr_text: str, *, max_terms: int = 24) -> list[str]:
    """Extract per-slide domain terms (2-8 char Chinese & 3-24 char English) for time-aligned matching."""
    cleaned = clean_ppt_ocr_text(ocr_text or "")
    if not cleaned:
        return []
    scores: dict[str, float] = {}
    chunks = re.split(
        r"[\s,，。；;：:、()（）\[\]【】<>《》/\\|+=*·•]+|[的了和与为中是在对把将由从则若]+",
        cleaned,
    )
    for raw in chunks:
        tok = raw.strip(".-_ ")
        if not tok:
            continue
        low = tok.lower()
        if low in _HOTWORD_STOPLIST:
            continue
        if re.fullmatch(r"[A-Za-z0-9_\-]{1,5}", tok) and any(ch.isdigit() for ch in tok):
            continue
        if re.fullmatch(r"\d+(?:\.\d+)?(?:kb|mb|gb)?", low):
            continue
        is_cn = bool(re.fullmatch(r"[\u4e00-\u9fff]{2,8}", tok))
        is_en = bool(re.fullmatch(r"[A-Za-z][A-Za-z0-9\-]{2,23}", tok))
        if not (is_cn or is_en):
            continue
        bonus = 2.5 if (is_cn and _TERM_SUFFIX_RE.search(tok)) else (1.5 if len(tok) >= 3 else 1.0)
        scores[tok] = scores.get(tok, 0.0) + bonus

    ranked = sorted(scores.items(), key=lambda kv: (-kv[1], -len(kv[0])))
    return [term for term, _ in ranked[:max_terms]]


def filter_clean_hotwords(ocr_texts: Iterable[str], max_terms: int = 20) -> list[str]:
    """Extract concise academic terms from active PPT OCR, dropping system/UI/sentence noise."""
    scores: dict[str, float] = {}
    for text in ocr_texts:
        # Split on punctuation and common Chinese function particles to isolate noun phrases
        chunks = re.split(r"[\s,，。；;：:、()（）\[\]【】<>《》/\\|+=]+|[的了和与为中是在对把将由从则若]+", text)
        for raw in chunks:
            tok = raw.strip(".-_ ")
            if not tok:
                continue
            low = tok.lower()
            if low in _HOTWORD_STOPLIST:
                continue
            # Filter pure numbers, short codes like C2-3 / ba1 / b2a2, or overly long fragments
            if re.fullmatch(r"[A-Za-z0-9_\-]{1,5}", tok) and any(ch.isdigit() for ch in tok):
                continue
            if re.fullmatch(r"\d+(?:\.\d+)?(?:kb|mb|gb)?", low):
                continue
            is_cn = bool(re.fullmatch(r"[\u4e00-\u9fff]{2,7}", tok))
            is_en = bool(re.fullmatch(r"[A-Za-z][A-Za-z\-]{3,18}", tok))
            if not (is_cn or is_en):
                continue
            bonus = 2.5 if (is_cn and _TERM_SUFFIX_RE.search(tok)) else 1.0
            scores[tok] = scores.get(tok, 0.0) + bonus

    ranked = sorted(scores.items(), key=lambda kv: (-kv[1], len(kv[0])))
    return [term for term, _ in ranked[:max_terms]]
