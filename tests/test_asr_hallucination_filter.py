"""Tests for the ASR hallucination filter (silence / ending-music artefacts).

Real case this guards: a 148-minute lecture where, right after the teacher said "下课",
Whisper produced «请不吝点赞 订阅 转发 打赏支持明镜与点点栏目» and echoed the prompt
«大学课堂普通话讲解» over the ending music.
"""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Any

ENGINE_SRC = Path(__file__).resolve().parents[1] / "app" / "engine" / "src"
if str(ENGINE_SRC) not in sys.path:
    sys.path.insert(0, str(ENGINE_SRC))

from yanhe_engine.pipeline.asr_runner import sanitize_transcribed_segments  # noqa: E402

PROMPT = "以下是大学课堂普通话讲解。"
DURATION = 8934.0  # 148 分钟的课


def _seg(start: float, end: float, text: str, **extra: Any) -> dict[str, Any]:
    seg: dict[str, Any] = {"start": start, "end": end, "text": text}
    seg.update(extra)
    return seg


def _run(segments: list[dict[str, Any]], *, total: float = DURATION) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    return sanitize_transcribed_segments(segments, total_duration=total, prompt=PROMPT)


def test_subtitle_boilerplate_is_dropped() -> None:
    """「点赞+订阅/打赏/明镜」这类字幕套话必须剔除。"""
    bad = _seg(
        8872.0,
        8935.0,
        "他们也有，请不吝点赞 订阅 转发 打赏支持明镜与点点栏目，大学课堂普通话讲解。",
        avg_logprob=-1.4,
        no_speech_prob=0.9,
    )
    kept, dropped = _run([bad])
    assert kept == []
    assert dropped and dropped[0]["reason"] == "字幕套话幻觉"


def test_prompt_echo_is_dropped() -> None:
    """模型在静音处把初始提示词原样吐回来，属于幻觉。"""
    bad = _seg(8780.0, 8782.0, "大学课堂普通话讲解。")
    kept, dropped = _run([bad])
    assert kept == []
    assert dropped and dropped[0]["reason"] == "提示词回声幻觉"


def test_trailing_low_confidence_long_block_is_dropped() -> None:
    """片尾超长且置信度差的块（本例 23.7 秒）按噪声处理。"""
    bad = _seg(
        8788.0,
        8812.0,
        "大学教授，大学生，大学老师，大学同学，大学学员，大学经理人",
        avg_logprob=-1.1,
        no_speech_prob=0.85,
    )
    kept, dropped = _run([bad])
    assert kept == []
    assert dropped and dropped[0]["reason"] == "片尾低置信长段"


def test_real_sentence_is_kept() -> None:
    """正常课堂讲解一句都不能丢。"""
    good = _seg(60.0, 70.0, "基因突变可以发生于体细胞上，也可以发生于生殖细胞上。", avg_logprob=-0.2, no_speech_prob=0.02)
    kept, dropped = _run([good])
    assert kept == [good]
    assert dropped == []


def test_mid_lecture_long_block_is_kept() -> None:
    """课程中段的长段（老师慢慢口述）不能因为“长”就被删。"""
    mid = _seg(
        2780.0,
        3030.0,
        "后面是结构基因，通常的启动子是负责这样一个基因的开关一样，负责的基因开启的关键就是它转录还是不转录。",
        avg_logprob=-1.5,
        no_speech_prob=0.9,
    )
    kept, dropped = _run([mid])
    assert kept == [mid]
    assert dropped == []


def test_trailing_good_confidence_block_is_kept() -> None:
    """片尾也可能是老师真的在下课前说正事，置信度正常就必须保留。"""
    good = _seg(8850.0, 8880.0, "主要的目的就是从基因组学层面产生一个治疗方案，对肿瘤进行精准治疗。", avg_logprob=-0.3, no_speech_prob=0.1)
    kept, dropped = _run([good])
    assert kept == [good]
    assert dropped == []


def test_no_confidence_fields_never_drops_tail_content() -> None:
    """没有置信度信息时不许瞎删（宁保留、不丢内容）。"""
    seg = _seg(8850.0, 8900.0, "下课以后请大家交作业到前边来。")
    kept, dropped = _run([seg])
    assert kept == [seg]
    assert dropped == []


def test_empty_text_is_skipped() -> None:
    kept, dropped = _run([_seg(10.0, 12.0, "   ")])
    assert kept == []
    assert dropped == []


def test_report_keeps_start_and_text_for_diagnostics() -> None:
    """剔除记录要能查到“什么时候删了什么”，方便排查。"""
    bad = _seg(8888.0, 8890.0, "谢谢观看")
    _kept, dropped = _run([bad])
    assert dropped[0]["start"] == 8888.0
    assert dropped[0]["text"] == "谢谢观看"


# --- 误伤防护（真实课例回归：专业导论第 8 周把航天器讲解听成“明镜与工程”）---------------
def test_mingjing_inside_real_sentence_is_kept() -> None:
    """「明镜」可能只是别的词被听错，长句里单独出现不能删。"""
    real = _seg(
        1126.0,
        1150.0,
        "另外就是说明镜与工程、飞行器，另外就是我们就专用的，反正传统的航空间这些企业是我们比辞行动力学现在，航天器设计与工程。",
    )
    kept, dropped = _run([real])
    assert kept == [real]
    assert dropped == []


def test_mingjing_with_subtitle_context_is_dropped() -> None:
    """带上“订阅/打赏”等字幕用语，才是真幻觉。"""
    bad = _seg(8770.0, 8774.0, "明镜需要您的支持，欢迎订阅明镜。")
    _kept, dropped = _run([bad])
    assert dropped and dropped[0]["reason"] == "字幕套话幻觉"


def test_short_mingjing_sentence_is_dropped() -> None:
    """很短的一句“明镜”，不可能是课堂讲解。"""
    bad = _seg(500.0, 502.0, "明镜。")
    _kept, dropped = _run([bad])
    assert dropped


def test_short_prompt_fragment_is_kept() -> None:
    """“课堂讲解”这种 4 字短句不能被当成提示词回声（宁可留着）。"""
    seg = _seg(300.0, 304.0, "课堂讲解")
    kept, dropped = _run([seg])
    assert kept == [seg]
    assert dropped == []


def test_mingjing_with_unrelated_words_is_kept() -> None:
    """“转发展 / 支持”这类词会和字幕用语撞车，不能算幻觉线索。"""
    seg = _seg(
        7754.0,
        7760.0,
        "不是说明镜钙钙钙，许多电池、许多，所以，这就是，同学科技成统，学科技成果转发展示，学科技成果转发展。",
    )
    kept, dropped = _run([seg])
    assert kept == [seg]
    assert dropped == []


# --- 真实课例第二轮校准（2026-12-09 重跑 961096 后按实测数据收紧）----------------------
def test_short_tail_garbage_is_dropped() -> None:
    """片尾 6 秒的“大学考虑课，小学试图…”这类短垃圾也要删（实测最后 3 分钟只命中它）。"""
    bad = _seg(8782.0, 8788.0, "大学考虑课，小学试图，大学研究课。", avg_logprob=-0.7601, no_speech_prob=0.6279)
    kept, dropped = _run([bad])
    assert kept == []
    assert dropped and dropped[0]["reason"] == "片尾低置信长段"


def test_final_dismissal_line_is_kept() -> None:
    """“下课。”这种 1 秒的真话必须留下（实测 avg=-0.72 / nsp=0.19）。"""
    bye = _seg(8773.0, 8774.0, "下课。", avg_logprob=-0.7235, no_speech_prob=0.1858)
    kept, dropped = _run([bye])
    assert kept == [bye]
    assert dropped == []


def test_prompt_echo_is_stripped_from_real_sentence() -> None:
    """真句子尾巴上粘了提示词，只切掉回声，不能整句删。"""
    seg = _seg(308.0, 320.0, "核酸的突变故意导致有些课堂普通话讲解。", avg_logprob=-0.6518, no_speech_prob=0.0376)
    kept, dropped = _run([seg])
    assert len(kept) == 1
    assert kept[0]["text"] == "核酸的突变故意导致有些"
    assert dropped == []


def test_echo_residue_batch_is_dropped() -> None:
    """同一个解码批次里跟在回声后面的碎句（概率完全相同）一起清掉。"""
    segs = [
        _seg(5053.0, 5055.0, "第1个课堂普通话讲解。", avg_logprob=-0.8225, no_speech_prob=0.7002),
        _seg(5055.0, 5057.0, "第2个试验。", avg_logprob=-0.8225, no_speech_prob=0.7002),
        _seg(5057.0, 5059.0, "第3个证据。", avg_logprob=-0.8225, no_speech_prob=0.7002),
    ]
    kept, dropped = _run(segs)
    assert kept == []
    assert len(dropped) == 3
    assert {d["reason"] for d in dropped} == {"提示词回声幻觉", "回声批残留"}


def test_echo_residue_does_not_swallow_later_real_speech() -> None:
    """清完残渣后必须立刻恢复“正常保留”，不能一路删下去。"""
    segs = [
        _seg(5053.0, 5055.0, "第1个课堂普通话讲解。", avg_logprob=-0.8225, no_speech_prob=0.7002),
        _seg(5064.0, 5074.0, "这个AGO蛋白去结合，产生诱导沉默复合体。", avg_logprob=-0.4536, no_speech_prob=0.3904),
    ]
    kept, dropped = _run(segs)
    assert len(kept) == 1 and "AGO" in kept[0]["text"]
    assert len(dropped) == 1
