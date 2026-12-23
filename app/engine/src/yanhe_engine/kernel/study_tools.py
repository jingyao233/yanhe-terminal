"""Study closed-loop tools: Quiz/Anki/CheatSheet generation, cost estimation, mistakes, and Pomodoro stats (E07, E10, E11, E12, F03, F06)."""

from __future__ import annotations

import csv
import io
import json
from pathlib import Path
import re
import time
from typing import Any
import uuid

from yanhe_engine.kernel.jsonio import load_json_or


_LLM_RATES_RMB_PER_1M: list[tuple[str, tuple[float, float]]] = [
    ("deepseek-chat", (2.00, 8.00)),
    ("deepseek-reasoner", (4.00, 16.00)),
    ("qwen3.5-flash", (0.20, 2.00)),
    ("qwen3.5-plus", (0.80, 4.80)),
    ("qwen3-vl-plus", (1.00, 10.00)),
    ("qwen-turbo", (0.30, 0.60)),
    ("qwen-plus", (0.80, 2.00)),
    ("qwen-max", (2.40, 9.60)),
    ("glm-4-flash", (0.00, 0.00)),
    ("glm-4-plus", (5.00, 5.00)),
    ("kimi", (2.00, 10.00)),
    ("moonshot", (2.00, 10.00)),
    ("gemini-2.5-flash", (1.10, 4.40)),
    ("gemini-2.5-pro", (9.00, 72.00)),
    ("gpt-4o-mini", (1.10, 4.40)),
    ("gpt-4o", (18.00, 72.00)),
]


def calculate_llm_cost_rmb(
    model: str,
    input_tokens: int,
    output_tokens: int,
    cache_hit_tokens: int = 0,
) -> dict[str, Any]:
    """Calculate RMB cost from actual/estimated token counts using unified model pricing."""
    norm = (model or "").strip().lower()
    in_rate, out_rate = (0.80, 3.20)
    matched = False
    for prefix, rates in _LLM_RATES_RMB_PER_1M:
        if norm == prefix or norm.startswith(prefix):
            in_rate, out_rate = rates
            matched = True
            break

    billable_in = max(0, input_tokens - max(0, cache_hit_tokens)) + max(0, cache_hit_tokens) * 0.2
    cost_rmb = (billable_in / 1_000_000) * in_rate + (max(0, output_tokens) / 1_000_000) * out_rate
    return {
        "model": model,
        "input_tokens": int(max(0, input_tokens)),
        "output_tokens": int(max(0, output_tokens)),
        "cache_hit_tokens": int(max(0, cache_hit_tokens)),
        "total_tokens": int(max(0, input_tokens) + max(0, output_tokens)),
        "estimated_cost_rmb": round(cost_rmb, 5),
        "rate_known": matched,
    }


def estimate_llm_cost(text: str, model: str = "qwen3.5-flash") -> dict[str, Any]:
    """Estimate input/output tokens and RMB cost for a note generation or refinement call (E07)."""
    char_count = len(text or "")
    # Rough Chinese/mixed token heuristic (~1.35 chars per token)
    input_tokens = max(100, int(char_count / 1.35))
    output_tokens = max(200, int(input_tokens * 0.45))
    return calculate_llm_cost_rmb(model, input_tokens, output_tokens)


def generate_study_pack_local(session_dir: Path, notes_md: str) -> dict[str, Any]:
    """Deterministically extract Quiz questions, Anki CSV cards, and a Cheat Sheet from session notes/transcript (E11, E12, E10)."""
    text = notes_md.strip()
    if not text:
        notes_file = session_dir / "notes" / "notes.md"
        if notes_file.exists():
            text = notes_file.read_text(encoding="utf-8")

    # Extract headings and bullet points for cards & cheat sheet
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    headings: list[str] = []
    facts: list[tuple[str, str]] = []
    current_h = "核心知识点"
    for ln in lines:
        if ln.startswith("#"):
            current_h = ln.lstrip("#").strip()
            if current_h not in headings:
                headings.append(current_h)
        elif ln.startswith(("-", "*", "•")) and len(ln) > 6:
            body = ln.lstrip("-*• ").strip()
            if "：" in body or ":" in body:
                sep = "：" if "：" in body else ":"
                q, a = body.split(sep, 1)
                if len(q.strip()) >= 2 and len(a.strip()) >= 2:
                    facts.append((q.strip(), a.strip()))
            else:
                facts.append((current_h, body))

    if not facts:
        facts = [(current_h, "请结合课堂录音与 PPT 复习本节核心概念与公式推导。")]

    quiz = []
    for idx, (topic, ans) in enumerate(facts[:8], 1):
        quiz.append(
            {
                "id": f"q{idx}",
                "question": f"关于「{topic}」，以下哪项表述最准确？",
                "answer": ans,
                "key_point": bool(re.search(r"(重点|考点|必考|注意|关键|公式)", ans)),
            }
        )

    # Anki CSV
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["Front", "Back", "Tags"])
    course_tag = session_dir.parent.name.replace(" ", "_")
    for topic, ans in facts[:30]:
        writer.writerow([topic, ans, f"yanhe {course_tag}"])
    anki_csv = buf.getvalue()

    # Cheat Sheet Markdown
    cheat_lines = [f"# {session_dir.name} · 考前速查 Cheat Sheet", ""]
    if headings:
        cheat_lines.append("## 核心脉络")
        for h in headings[:12]:
            cheat_lines.append(f"- {h}")
        cheat_lines.append("")
    cheat_lines.append("## 高频考点与定义速记")
    for topic, ans in facts[:20]:
        mark = " **[考点]**" if re.search(r"(重点|考点|必考|注意|关键|公式)", ans) else ""
        cheat_lines.append(f"- **{topic}**{mark}：{ans}")

    exports_dir = session_dir / "exports"
    exports_dir.mkdir(parents=True, exist_ok=True)
    anki_path = exports_dir / "anki_cards.csv"
    cheat_path = exports_dir / "cheat_sheet.md"
    anki_path.write_text(anki_csv, encoding="utf-8-sig")
    cheat_path.write_text("\n".join(cheat_lines), encoding="utf-8")

    return {
        "quiz": quiz,
        "anki_csv_path": str(anki_path),
        "cheat_sheet_path": str(cheat_path),
        "cheat_sheet_markdown": "\n".join(cheat_lines),
        "card_count": min(len(facts), 30),
    }


def refine_note_selection(selected_text: str, instruction: str = "精炼并补充考点标注") -> str:
    """Apply deterministic academic cleanup, LaTeX wrapping, and key-point highlighting when offline or as fast local pass (E07, E10)."""
    text = (selected_text or "").strip()
    if not text:
        return ""
    # Wrap inline math expressions like x^2 + y^2 = z^2 if not already in $...$
    if "$" not in text:
        text = re.sub(r"\b([A-Za-z]\w*\s*[=<>]\s*[-+*/\w^().]+(?:\s*[-+*/^]\s*[-+*/\w^().]+)*)", r"$\1$", text)
    # Highlight exam cues
    text = re.sub(r"(重点|必考|常考|注意|易错点)", r"**[\1]**", text)
    if "公式" in instruction and "$$" not in text:
        return f"> [{instruction}]\n\n{text}"
    return text


class StudyJsonStore:
    """Lightweight JSON persistence for ErrorBook mistakes (F03) and Pomodoro logs (F06)."""

    def __init__(self, root: Path) -> None:
        self.root = root
        self.meta_dir = root / "_study_meta"
        self.meta_dir.mkdir(parents=True, exist_ok=True)
        self.mistakes_file = self.meta_dir / "mistakes.json"
        self.pomodoro_file = self.meta_dir / "pomodoro.json"

    def list_mistakes(self) -> list[dict[str, Any]]:
        data = load_json_or(self.mistakes_file, [])
        return data if isinstance(data, list) else []

    def add_mistake(
        self,
        course_name: str,
        question: str,
        analysis: str,
        tag: str = "薄弱点",
        *,
        source_qid: str = "",
        root_cause: str = "",
    ) -> list[dict[str, Any]]:
        items = self.list_mistakes()
        now_str = time.strftime("%Y-%m-%d %H:%M")
        qid = (source_qid or "").strip()
        if qid:
            for existing in items:
                if str(existing.get("source_qid") or "").strip() == qid:
                    existing["course_name"] = course_name
                    existing["question"] = question
                    existing["analysis"] = analysis
                    existing["tag"] = tag
                    if root_cause:
                        existing["root_cause"] = root_cause
                    existing["wrong_count"] = int(existing.get("wrong_count", 1)) + 1
                    existing["updated_at"] = now_str
                    self.mistakes_file.write_text(
                        json.dumps(items, indent=2, ensure_ascii=False), encoding="utf-8"
                    )
                    return items
        entry: dict[str, Any] = {
            "id": uuid.uuid4().hex[:8],
            "course_name": course_name,
            "question": question,
            "analysis": analysis,
            "tag": tag,
            "created_at": now_str,
        }
        if qid:
            entry["source_qid"] = qid
            entry["wrong_count"] = 1
        if root_cause:
            entry["root_cause"] = root_cause
        items.insert(0, entry)
        self.mistakes_file.write_text(json.dumps(items, indent=2, ensure_ascii=False), encoding="utf-8")
        return items

    def delete_mistake(self, item_id: str) -> list[dict[str, Any]]:
        items = [x for x in self.list_mistakes() if x.get("id") != item_id]
        self.mistakes_file.write_text(json.dumps(items, indent=2, ensure_ascii=False), encoding="utf-8")
        return items

    def get_pomodoro_stats(self) -> dict[str, Any]:
        empty: dict[str, Any] = {"total_minutes": 0, "sessions_count": 0, "history": []}
        data = load_json_or(self.pomodoro_file, empty)
        return data if isinstance(data, dict) else empty

    def log_pomodoro(self, minutes: int, course_name: str = "专注学习") -> dict[str, Any]:
        data = self.get_pomodoro_stats()
        data["total_minutes"] = int(data.get("total_minutes", 0)) + max(1, int(minutes))
        data["sessions_count"] = int(data.get("sessions_count", 0)) + 1
        hist = list(data.get("history", []))
        hist.insert(0, {"minutes": minutes, "course_name": course_name, "at": time.strftime("%Y-%m-%d %H:%M")})
        data["history"] = hist[:30]
        self.pomodoro_file.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
        return data
