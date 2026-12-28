"""Tests for exam question bank phase 1: import, dedup, blueprint, SM-2 schedule, mistake sync."""

from __future__ import annotations

from pathlib import Path

from yanhe_engine.kernel.question_bank import (
    add_or_update_question,
    compute_sm2_exam_schedule,
    delete_question,
    get_question_bank_overview,
    import_compact_quizzes,
    merge_questions,
    record_quiz_attempt,
)
from yanhe_engine.kernel.study_tools import StudyJsonStore
from yanhe_engine.pipeline.model_hub import UnifiedModelHub


def test_import_compact_quizzes_and_dedup(tmp_path: Path) -> None:
    course_dir = tmp_path / "人工智能与计算科学A"
    sess_dir = course_dir / "第10周 星期五 第2大节"
    (sess_dir / "notes").mkdir(parents=True)
    (sess_dir / "notes" / "notes_compact.md").write_text(
        """# 搜索算法精编

## 1. 核心骨架
略

## 5. 闭卷实战自测
1. A* 算法满足最优性的前提是？
A. 启发函数可采纳
B. 图必须无环
> **解题思路与踩分点：** 区分可采纳性与一致性。
> **参考答案：** A

2. 请简述 Alpha-Beta 剪枝的作用。
> **参考答案：** 在不改变 minimax 结果的前提下剪除无效分支。
""",
        encoding="utf-8",
    )
    res1 = import_compact_quizzes(course_dir)
    assert res1["added"] == 2
    assert res1["skipped"] == 0

    res2 = import_compact_quizzes(course_dir)
    assert res2["added"] == 0
    assert res2["skipped"] == 2
    assert res2["total"] == 2


def test_past_paper_merge_blueprint_and_sm2_mistake_sync(tmp_path: Path) -> None:
    course_dir = tmp_path / "机械工程基础I"
    course_dir.mkdir(parents=True)
    study_store = StudyJsonStore(tmp_path)

    _, added, skipped = merge_questions(
        course_dir,
        [
            {
                "source": "past_paper",
                "year": "2024",
                "paper_name": "2024 期末A卷",
                "order_in_paper": 1,
                "stem": "如图所示，标注直径尺寸应加什么符号？",
                "options": ["A. R", "B. Φ", "C. SΦ", "D. t"],
                "answer": "B",
                "knowledge_tags": ["尺寸标注"],
            },
            {
                "source": "past_paper",
                "year": "2024",
                "paper_name": "2024 期末A卷",
                "order_in_paper": 2,
                "stem": "简述标题栏的布置位置与方向要求。",
                "answer": "位于右下角，看图方向与标题栏方向一致。",
                "knowledge_tags": ["标题栏", "尺寸标注"],
            },
            {"stem": ""},  # bad row should be skipped safely
        ],
        default_source="past_paper",
    )
    assert added == 2
    assert skipped == 1

    ov = get_question_bank_overview(course_dir)
    assert ov["stats"]["past_paper"] == 2
    assert ov["blueprint"]["has_past_papers"] is True
    assert ov["blueprint"]["years"] == ["2024"]
    assert ov["blueprint"]["top_tags"][0]["tag"] == "尺寸标注"
    assert ov["questions"][0]["has_figure_ref"] is True

    qid = ov["questions"][0]["id"]
    # First wrong -> requeue + sync mistake
    r1 = record_quiz_attempt(
        course_dir,
        qid=qid,
        outcome="wrong",
        root_cause="审题失误",
        sync_mistake_store=study_store,
    )
    assert r1["progress"]["requeue_now"] is True
    assert r1["progress"]["mastery"] == "weak"
    assert len(study_store.list_mistakes()) == 1

    # Second wrong on same question -> idempotent update (no duplicate mistake row)
    record_quiz_attempt(
        course_dir,
        qid=qid,
        outcome="wrong",
        root_cause="概念不清",
        sync_mistake_store=study_store,
    )
    mistakes = study_store.list_mistakes()
    assert len(mistakes) == 1
    assert mistakes[0]["wrong_count"] == 2
    assert mistakes[0]["root_cause"] == "概念不清"

    # Single mastered click -> immediately mastered (interval capped near exam date)
    s1 = compute_sm2_exam_schedule(None, "mastered", days_until_exam=3)
    assert s1["mastery"] == "mastered"
    assert s1["interval_days"] == 1  # capped near exam date
    s2 = compute_sm2_exam_schedule(s1, "mastered", days_until_exam=3)
    assert s2["mastery"] == "mastered"


def test_manual_crud_and_loose_json_parser(tmp_path: Path) -> None:
    course_dir = tmp_path / "数学分析I"
    course_dir.mkdir(parents=True)
    created = add_or_update_question(course_dir, {"stem": "求极限 $\\lim_{x\\to 0} \\frac{\\sin x}{x}$", "answer": "1"})
    updated = add_or_update_question(course_dir, {"answer": "等于 1"}, qid=created["id"])
    assert updated["answer"] == "等于 1"
    delete_question(course_dir, created["id"])
    assert get_question_bank_overview(course_dir)["stats"]["total"] == 0

    parsed = UnifiedModelHub._parse_json_array_loose('```json\n[{"stem":"Q1","answer":"A"}]\n```')
    assert len(parsed) == 1 and parsed[0]["stem"] == "Q1"


def test_collect_generation_context_and_grade_fallback(tmp_path: Path) -> None:
    from yanhe_engine.kernel.question_bank import collect_generation_context

    course_dir = tmp_path / "计算机网络"
    prep = course_dir / "_exam_prep"
    prep.mkdir(parents=True)
    (prep / "syllabus.txt").write_text("重点掌握 TCP 拥塞控制与子网划分。", encoding="utf-8")
    sess = course_dir / "第5周 星期二 第2大节"
    (sess / "notes").mkdir(parents=True)
    (sess / "notes" / "notes_compact.md").write_text("# 传输层\n慢开始与拥塞避免。", encoding="utf-8")

    ctx = collect_generation_context(course_dir)
    assert "TCP 拥塞控制" in ctx
    assert "慢开始与拥塞避免" in ctx

    hub = UnifiedModelHub.__new__(UnifiedModelHub)
    hub._chat = lambda *args, **kwargs: '```json\n{"score": 90, "verdict": "mastered", "hit_points": ["提及慢开始"], "missing_points": [], "feedback": "回答准确"}\n```'  # type: ignore[method-assign]
    hub.api_key = "test"
    hub.cfg = type("Cfg", (), {"provider": "openai", "model": "test", "base_url": "https://example.com"})()
    res = hub.grade_subjective_answer(
        stem="简述 TCP 慢开始",
        reference_answer="cwnd 指数增长",
        rubric=["cwnd"],
        user_answer="cwnd 每 RTT 翻倍",
    )
    assert res["score"] == 90 and res["verdict"] == "mastered"


def test_mock_exam_and_paper_exports(tmp_path: Path) -> None:
    from yanhe_engine.kernel.question_bank import build_mock_exam, export_question_bank_paper

    course_dir = tmp_path / "操作系统"
    course_dir.mkdir(parents=True)
    merge_questions(
        course_dir,
        [
            {"source": "past_paper", "year": "2024", "order_in_paper": 1, "stem": "进程与线程的主要区别是？", "answer": "资源分配单位不同"},
            {"source": "past_paper", "year": "2024", "order_in_paper": 2, "stem": "以下哪种调度算法可能饥饿？", "options": ["A. RR", "B. SJF"], "answer": "B"},
        ],
    )
    paper = build_mock_exam(course_dir, count=2, source_mode="past_only", year="2024", minutes=30)
    assert paper["count"] == 2
    assert paper["minutes"] == 30

    md_blank = export_question_bank_paper(course_dir, fmt="md", variant="blank", question_ids=paper["question_ids"])
    md_text = Path(md_blank["path"]).read_text(encoding="utf-8")
    assert "\r\r\n" not in md_text
    assert "作答区" in md_text
    assert "资源分配单位不同" not in md_text

    md_ans = export_question_bank_paper(course_dir, fmt="md", variant="answer", question_ids=paper["question_ids"])
    assert "资源分配单位不同" in Path(md_ans["path"]).read_text(encoding="utf-8")

    docx_res = export_question_bank_paper(course_dir, fmt="docx", variant="blank", question_ids=paper["question_ids"])
    assert Path(docx_res["path"]).exists() and Path(docx_res["path"]).stat().st_size > 1000


def test_v5_micro_batches_cues_dedup_cursor_and_bundle(tmp_path: Path) -> None:
    from yanhe_engine.kernel.question_bank import (
        audit_question_bank,
        batch_delete_questions,
        collect_generation_batches,
        export_json_bundle,
        extract_teacher_exam_cues,
        get_concise_analytics,
        import_json_bundle,
        is_near_duplicate_stem,
        load_last_cursors,
        reset_quiz_progress,
        save_last_cursor,
    )

    course_dir = tmp_path / "高等数学"
    for w in range(1, 5):
        sdir = course_dir / f"第{w}周 星期一 第1大节"
        (sdir / "notes").mkdir(parents=True)
        (sdir / "transcript").mkdir(parents=True)
        (sdir / "notes" / "notes.md").write_text(f"# 第{w}章\n核心定理与例题内容 {w}。" * 20, encoding="utf-8")
        (sdir / "transcript" / "transcript_cleaned.txt").write_text(
            f"今天天气不错。第{w}章这个洛必达法则期末必考，千万不要忘记验证未定式条件。", encoding="utf-8"
        )

    cues = extract_teacher_exam_cues(course_dir / "第1周 星期一 第1大节")
    assert "洛必达法则期末必考" in cues
    assert "天气不错" not in cues

    # 20 questions -> 4 micro-batches of 5 covering all 4 chapters (no 14k cutoff)
    batches = collect_generation_batches(course_dir, material_mode="hybrid", total_count=20, batch_size=5)
    assert len(batches) == 4
    assert {b["session_folder"] for b in batches} == {f"第{w}周 星期一 第1大节" for w in range(1, 5)}

    assert is_near_duplicate_stem(
        "计算矩阵 A 的全部特征值与对应特征向量",
        ["求矩阵 A 的全部特征值与对应特征向量"],
        threshold=0.80,
    )

    # Cursors, reset, audit, analytics, bundle round-trip
    merge_questions(
        course_dir,
        [
            {"source": "past_paper", "year": "2024", "stem": "求函数 f(x) 在 x=0 处的泰勒展开。", "answer": "1+x", "knowledge_tags": ["泰勒展开"], "session_folder": "第1周 星期一 第1大节"},
            {"source": "manual", "stem": "缺答案的测试题干内容至少十几个字。", "answer": "", "session_folder": "第2周 星期一 第1大节"},
        ],
    )
    ov = get_question_bank_overview(course_dir)
    q1, q2 = ov["questions"][0]["id"], ov["questions"][1]["id"]
    save_last_cursor(course_dir, "past_only", q1)
    assert load_last_cursors(course_dir)["past_only"] == q1

    record_quiz_attempt(course_dir, qid=q1, outcome="wrong", root_cause="公式记错")
    analytics = get_concise_analytics(course_dir)
    assert analytics["high_freq_weak"][0]["tag"] == "泰勒展开"
    assert analytics["root_causes"][0]["label"] == "公式记错"

    audit = audit_question_bank(course_dir)
    assert len(audit["missing_answer"]) == 1

    reset_quiz_progress(course_dir, [q1])
    assert get_question_bank_overview(course_dir)["stats"]["weak"] == 0

    bundle = export_json_bundle(course_dir)
    batch_delete_questions(course_dir, [q1, q2])
    assert get_question_bank_overview(course_dir)["stats"]["total"] == 0
    imp = import_json_bundle(course_dir, bundle)
    assert imp["added"] == 2



