"""阶段 23A 专项单元测试：课程级术语表三层合并、热词自动沉淀与接口读写。"""

from __future__ import annotations

import sys
from pathlib import Path

ENGINE_SRC = Path(__file__).resolve().parents[1] / "app" / "engine" / "src"
if str(ENGINE_SRC) not in sys.path:
    sys.path.insert(0, str(ENGINE_SRC))

from yanhe_engine.pipeline.asr_cleanup import TermGlossary  # noqa: E402


def test_course_glossary_three_layer_merge_and_override(tmp_path: Path) -> None:
    global_g = tmp_path / "global_glossary.json"
    course_g = tmp_path / "course_glossary.json"

    TermGlossary.save_course_glossary(global_g, {"全局术语": ["全误词"]})
    TermGlossary.save_course_glossary(course_g, {"全同态加密": ["全通态加密", "全同泰加密"]})

    g = TermGlossary.load_with_builtin(custom_path=global_g, course_glossary_path=course_g)
    fixed, pairs = g.apply("今天学习全通态加密和全误词。")
    assert fixed == "今天学习全同态加密和全局术语。"
    assert ("全通态加密", "全同态加密") in pairs
    assert ("全误词", "全局术语") in pairs


def test_merge_course_hotwords_seeds_without_overwriting_user_variants(tmp_path: Path) -> None:
    course_g = tmp_path / "glossary.json"
    TermGlossary.save_course_glossary(course_g, {"终止密码子": ["中止密码子"]})

    merged = TermGlossary.merge_course_hotwords(
        course_g,
        ["终止密码子", "核糖体", "信使RNA", "A"],
    )
    assert merged["终止密码子"] == ["中止密码子"]
    assert "核糖体" in merged
    assert "信使RNA" in merged
    assert "A" not in merged  # 单字不沉淀
