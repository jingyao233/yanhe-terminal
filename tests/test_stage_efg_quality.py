"""Tests for Stage E (progressive slide merge), F (Word fonts, DDL precision), and G (slide annotations)."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import imagehash
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "app" / "engine" / "src"))

from yanhe_engine.kernel.schedule import extract_ddl_candidates
from yanhe_engine.pipeline.exporter import export_notes_docx
from yanhe_engine.pipeline.ppt_filter import GlobalSlideDeduplicator


def _fake_phash(seed: int) -> str:
    img = Image.new("RGB", (64, 36), (255, 255, 255))
    for x in range(8 + seed, 24 + seed):
        for y in range(8, 28):
            img.putpixel((x, y), (30, 40, 50))
    return str(imagehash.phash(img))


def test_progressive_slide_merge_and_template_guard(tmp_path: Path):
    dedup = GlobalSlideDeduplicator()
    p1 = tmp_path / "slide_001.png"
    p2 = tmp_path / "slide_002.png"
    p3 = tmp_path / "slide_003.png"
    for p in (p1, p2, p3):
        p.write_bytes(b"png")

    h = _fake_phash(0)
    s1, is_new1 = dedup.register_observation(
        phash_str=h,
        ocr_text="神经网络基础 反向传播 梯度下降 学习率",
        image_path=p1,
        start_sec=10.0,
        end_sec=20.0,
    )
    assert is_new1 is True

    # 第2步动画：包含第1步全部核心词，且新增内容
    step2_text = "神经网络基础 反向传播 梯度下降 学习率 链式法则 局部最优 动量优化"
    assert dedup.is_progressive_step_of(s1, h, step2_text) is True
    dedup.upgrade_progressive_slide(s1, phash_str=h, ocr_text=step2_text, start_sec=20.0, end_sec=35.0)
    assert len(dedup.slides) == 1
    assert s1.segments[-1].end_sec == 35.0

    # 带相同固定模板页眉但正文完全不同的下一页，绝不误合并
    next_slide_text = "北京理工大学 人工智能学院 卷积神经网络 池化层 特征图"
    assert dedup.is_progressive_step_of(s1, _fake_phash(10), next_slide_text) is False


def test_docx_export_locks_eastasia_font(tmp_path: Path):
    from docx import Document
    from docx.oxml.ns import qn

    md = tmp_path / "notes.md"
    md.write_text(
        "# 行为智能\n\n## 核心概念\n\n- **反射弧**：最基础的响应机制\n\n| 方法 | 特点 |\n| --- | --- |\n| Q-Learning | 无模型 |\n",
        encoding="utf-8",
    )
    out = tmp_path / "out.docx"
    export_notes_docx(md, out)
    assert out.exists()

    doc = Document(str(out))
    rfonts = doc.styles["Normal"]._element.rPr.find(qn("w:rFonts"))
    assert rfonts is not None
    assert rfonts.get(qn("w:eastAsia")) == "Microsoft YaHei"
    assert len(doc.tables) == 1


def test_ddl_candidates_filter_lecture_noise():
    noisy_texts = [
        "今天我们来看第3周讲过的实验现象与实验原理",
        "这篇论文提出了新的作业调度算法，如图展示了结果",
        "课程考核方式：平时成绩占30%，期末考试占70%",
        "大作业截止时间：12月20日 23:59 提交至乐学",
    ]
    items = extract_ddl_candidates(course_name="人工智能", texts=noisy_texts, default_date="")
    titles = [it.title for it in items]
    assert len(items) == 2
    assert any("考核" in t or "30%" in t for t in titles)
    assert any("大作业" in t or "12月20日" in t for t in titles)
