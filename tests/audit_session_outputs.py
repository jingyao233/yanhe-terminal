"""Audit every artifact produced by one session run and print a plain-language report.

Usage:
    app\\engine\\.venv\\Scripts\\python.exe tests\\audit_session_outputs.py <session_dir>
"""

from __future__ import annotations

import json
import re
import statistics
import sys
from pathlib import Path


def mmss(sec: float) -> str:
    s = int(max(0.0, sec))
    return f"{s // 60:02d}:{s % 60:02d}"


def load_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def as_list(data):
    return data if isinstance(data, list) else data.get("segments", [])


def main() -> int:
    if len(sys.argv) < 2:
        print("用法: python tests/audit_session_outputs.py <课次目录>")
        return 2
    root = Path(sys.argv[1])
    if not root.exists():
        print(f"目录不存在: {root}")
        return 2

    problems: list[str] = []
    warnings: list[str] = []
    print(f"课次目录: {root}\n")

    # ---------------- meta.json ----------------
    meta_file = root / "meta.json"
    print("=" * 78)
    print("1) meta.json")
    print("=" * 78)
    if not meta_file.exists():
        problems.append("meta.json 不存在")
        print("  缺失！")
    else:
        meta = load_json(meta_file)
        print(f"  {json.dumps(meta, ensure_ascii=False)}")
        for key in ("course_name", "time_slot", "primary_title"):
            if not str(meta.get(key, "")).strip():
                problems.append(f"meta.json 缺少 {key}")
        if meta.get("primary_title") and meta.get("primary_title") == meta.get("time_slot"):
            warnings.append("primary_title 与 time_slot 相同（未生成主题主标题）")
        hot_txt = root / "transcript" / "hotwords.txt"
        if hot_txt.exists():
            words = [w for w in hot_txt.read_text(encoding="utf-8-sig").splitlines() if w.strip()]
            declared = meta.get("hotwords_count")
            print(f"  hotwords.txt 实际 {len(words)} 条 / meta 声明 {declared} 条")
            if declared is not None and declared != len(words):
                warnings.append(f"热词数量不一致（meta={declared}, 文件={len(words)}）")

    # ---------------- slides ----------------
    print("\n" + "=" * 78)
    print("2) 幻灯片产物")
    print("=" * 78)
    idx_file = root / "slides" / "slides_index.json"
    slides: list[dict] = []
    if not idx_file.exists():
        problems.append("slides_index.json 不存在")
        print("  缺失！")
    else:
        slides = load_json(idx_file).get("slides", [])
        print(f"  幻灯片页数: {len(slides)}")
        missing_png = [i for i, sl in enumerate(slides, 1) if not (root / "slides" / f"slide_{i:03d}.png").exists()]
        if missing_png:
            problems.append(f"缺图片的页面: {missing_png[:10]}")
        no_ocr = [i for i, sl in enumerate(slides, 1) if not str(sl.get("ocr_text", "")).strip()]
        if no_ocr:
            warnings.append(f"{len(no_ocr)} 页没有识别到文字: {no_ocr[:8]}")
        no_win = [i for i, sl in enumerate(slides, 1) if not sl.get("segments")]
        if no_win:
            problems.append(f"{len(no_win)} 页没有时间窗: {no_win[:8]}")
        # 时间窗应随页码递增
        starts = []
        for sl in slides:
            segs = sl.get("segments") or []
            if segs:
                starts.append(float(segs[0].get("start_sec", 0)))
        back = sum(1 for a, b in zip(starts, starts[1:]) if b < a)
        print(f"  时间窗起点倒退次数: {back}")
        if back:
            problems.append(f"幻灯片时间窗出现 {back} 处倒退")
        ends = [float(w.get("end_sec", 0)) for sl in slides for w in (sl.get("segments") or [])]
        if starts:
            print(f"  覆盖区间: {mmss(min(starts))} -> {mmss(max(ends))}")
        ui_like = [i for i, sl in enumerate(slides, 1) if re.search(r"(开始|插入|绘图|设计|切换|幻灯片放映)", str(sl.get("ocr_text", "")))]
        if ui_like:
            warnings.append(f"{len(ui_like)} 页疑似截到软件界面而非课件: {ui_like[:6]}")

    ocr_md = root / "slides" / "slides_ocr.md"
    pdf = root / "slides" / "slides.pdf"
    print(f"  slides_ocr.md: {'存在' if ocr_md.exists() else '缺失'} "
          f"({len(ocr_md.read_text(encoding='utf-8-sig').splitlines()) if ocr_md.exists() else 0} 行)")
    print(f"  slides.pdf: {'存在' if pdf.exists() else '缺失'} "
          f"({pdf.stat().st_size / 1024 / 1024:.1f} MB)" if pdf.exists() else "  slides.pdf: 缺失")
    if not pdf.exists():
        warnings.append("slides.pdf 未生成")

    clips = sorted((root / "slides").glob("clip_*.mp4"))
    if clips:
        bad = [c.name for c in clips if c.stat().st_size < 1024]
        print(f"  嵌入视频切片: {len(clips)} 个" + (f"，异常小: {bad}" if bad else ""))
        if bad:
            problems.append(f"切片文件异常: {bad}")
    else:
        print("  嵌入视频切片: 无")

    # ---------------- transcript ----------------
    print("\n" + "=" * 78)
    print("3) 逐字稿产物")
    print("=" * 78)
    raw_file = root / "transcript" / "asr_raw.json"
    cle_file = root / "transcript" / "transcript_cleaned.json"
    report_file = root / "transcript" / "proofread_report.json"
    merged = {"start": 0.0, "end": 0.0, "text": ""}

    if not raw_file.exists():
        problems.append("asr_raw.json 不存在")
        print("  asr_raw.json 缺失！")
    else:
        raw = as_list(load_json(raw_file))
        has_conf = sum(1 for s in raw if "avg_logprob" in s or "no_speech_prob" in s)
        print(f"  asr_raw.json: {len(raw)} 段，其中带置信度字段 {has_conf} 段")
        if has_conf == 0:
            warnings.append("asr_raw.json 没有置信度字段（旧版本产出？）")
        low = [s for s in raw if s.get("avg_logprob") is not None and float(s["avg_logprob"]) < -1.0]
        print(f"    低置信段（avg_logprob < -1.0）: {len(low)}")
        worst = sorted(raw, key=lambda s: float(s.get("avg_logprob", 0) or 0))[:3]
        for s in worst:
            print(f"    {mmss(s['start'])} avg={s.get('avg_logprob')} {str(s.get('text',''))[:40]}")

    if not cle_file.exists():
        problems.append("transcript_cleaned.json 不存在")
        print("  transcript_cleaned.json 缺失！")
    else:
        cle = as_list(load_json(cle_file))
        print(f"  transcript_cleaned.json: {len(cle)} 段")
        cjk = lambda t: len(re.findall(r"[\u4e00-\u9fff]", t))
        total_chars = sum(cjk(str(s.get("text", ""))) for s in cle)
        print(f"    中文字数: {total_chars}")
        # 时间单调
        prev = -1.0
        bad_order = 0
        for s in cle:
            st = float(s.get("start", 0))
            if st < prev - 0.01:
                bad_order += 1
            prev = float(s.get("end", st))
        print(f"    时间戳倒退次数: {bad_order}")
        if bad_order:
            problems.append(f"逐字稿有 {bad_order} 处时间倒退")
        # 覆盖率
        if cle:
            span = float(cle[-1].get("end", 0))
            print(f"    覆盖: {mmss(float(cle[0].get('start',0)))} -> {mmss(span)}")
        # 幻觉词
        boiler = [s for s in cle if re.search(r"(点赞|订阅|打赏|明镜|点点栏目|大学课堂普通话讲解)", str(s.get("text", "")))]
        print(f"    含幻觉套话的段: {len(boiler)}")
        for s in boiler[:5]:
            print(f"      !! {mmss(s['start'])} {str(s.get('text',''))[:50]}")
        if boiler:
            problems.append(f"仍有 {len(boiler)} 段含字幕套话/提示词回声")
        # 超长低密度段（只提示，不算错）
        long_dense = [
            (mmss(float(s.get("start", 0))), round(float(s.get("end", 0)) - float(s.get("start", 0)), 1))
            for s in cle
            if float(s.get("end", 0)) - float(s.get("start", 0)) > 30
        ]
        if long_dense:
            warnings.append(f"{len(long_dense)} 段时长超过 30 秒（静音段，用户已接受）: {long_dense[:5]}")
        # 采样展示
        print("    抽样 3 段:")
        for s in cle[:2] + cle[-1:]:
            print(f"      {mmss(s.get('start',0))}-{mmss(s.get('end',0))}  {str(s.get('text',''))[:56]}")

    txt_file = root / "transcript" / "transcript_cleaned.txt"
    print(f"  transcript_cleaned.txt: {'存在' if txt_file.exists() else '缺失'}")
    if not txt_file.exists():
        problems.append("transcript_cleaned.txt 不存在")
    if report_file.exists():
        rep = load_json(report_file)
        print(f"  proofread_report.json: 窗口 {rep.get('windows_total')} 个，成功 {rep.get('windows_ok')}，"
              f"失败 {rep.get('windows_failed')}，模型={rep.get('model')}")
        print(f"    字数 {rep.get('chars_in')} -> {rep.get('chars_out')}，段数 {rep.get('segments_before')} -> {rep.get('segments_after')}")
        if rep.get("failures"):
            print(f"    失败窗口: {rep['failures']}")
    else:
        warnings.append("proofread_report.json 不存在（未走 AI 校对）")

    # ---------------- notes ----------------
    print("\n" + "=" * 78)
    print("4) 笔记产物 notes.md")
    print("=" * 78)
    notes_file = root / "notes" / "notes.md"
    if not notes_file.exists():
        problems.append("notes.md 不存在")
        print("  缺失！")
    else:
        notes = notes_file.read_text(encoding="utf-8-sig")
        lines = notes.splitlines()
        print(f"  字数: {len(notes)}   行数: {len(lines)}")
        stamps = [m for m in re.findall(r"\[(\d{2,3}):(\d{2})\]", notes)]
        stamp_sec = [int(a) * 60 + int(b) for a, b in stamps]
        print(f"  时间戳数量: {len(stamp_sec)}   最大: {mmss(max(stamp_sec)) if stamp_sec else '无'}")
        if stamp_sec:
            back = [(mmss(stamp_sec[i]), mmss(stamp_sec[i + 1])) for i in range(len(stamp_sec) - 1) if stamp_sec[i + 1] < stamp_sec[i] - 1]
            print(f"  时间戳倒退次数: {len(back)}")
            if back:
                problems.append(f"笔记时间戳有 {len(back)} 处倒退，例如 {back[:3]}")
        ppts = [int(x) for x in re.findall(r"(?:PPT[_ ]|#P)(\d+)", notes)]
        print(f"  页码引用: {len(ppts)} 处，最大页 {max(ppts) if ppts else '无'}")
        if slides and ppts and max(ppts) > len(slides):
            problems.append(f"笔记引用了不存在的第 {max(ppts)} 页（共 {len(slides)} 页）")
        heads = re.findall(r"^#{1,3} (.+)$", notes, re.M)
        dup = {h for h in heads if heads.count(h) > 1}
        print(f"  标题数: {len(heads)}   重复标题: {len(dup)} 种")
        if dup:
            warnings.append(f"{len(dup)} 个标题重复: {list(dup)[:4]}")
        boiler = re.findall(r"(点赞|订阅|打赏|明镜|点点栏目|大学课堂普通话讲解)", notes)
        print(f"  笔记里残留幻觉词: {len(boiler)} 处")
        if boiler:
            problems.append(f"笔记里仍有 {len(boiler)} 处幻觉套话")
        print("  小标题抽样（前 6 个）:")
        for h in heads[:6]:
            print(f"    {h[:56]}")

    # ---------------- 汇总 ----------------
    print("\n" + "=" * 78)
    print("汇总")
    print("=" * 78)
    if problems:
        print(f"❌ 严重问题 {len(problems)} 项:")
        for p in problems:
            print(f"   - {p}")
    else:
        print("✅ 没有发现严重问题")
    if warnings:
        print(f"⚠️ 提示 {len(warnings)} 项:")
        for w in warnings:
            print(f"   - {w}")
    return 1 if problems else 0


if __name__ == "__main__":
    raise SystemExit(main())
