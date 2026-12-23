"""Single-session & full-course interactive mindmap builder (Stage 23B + Stage 3 semantic upgrade)."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from yanhe_engine.kernel.jsonio import load_json_or, read_text_flexible

_HEADING_RE = re.compile(r"^(#{1,4})\s+(.+)$")
_TIME_RE = re.compile(r"\[(\d{1,3}):(\d{2})\]")
_SLIDE_RE = re.compile(r"\[PPT[_\s]?(\d+)\]", re.IGNORECASE)
_BOLD_RE = re.compile(r"\*\*([^*]{2,48})\*\*")
_NOISE_NODE_RE = re.compile(
    r"^(?:本段小结|课堂小结|小结|课程导览|核心考点与知识框架|课程导入|导入|回顾|直觉理解|直觉解释|拓展思考|拓展提示|注意事项|温馨提示|作业要求|参考阅读)$"
)
_ALLOWED_BADGES = {"考点", "公式", "易错", "推导"}


def _extract_node_anchors(text: str) -> dict[str, Any]:
    meta: dict[str, Any] = {}
    tm = _TIME_RE.search(text)
    if tm:
        meta["time_sec"] = int(tm.group(1)) * 60 + int(tm.group(2))
    sm = _SLIDE_RE.search(text)
    if sm:
        meta["slide_num"] = int(sm.group(1))
    return meta


def _strip_anchors_and_md(text: str) -> str:
    s = _TIME_RE.sub("", text)
    s = re.sub(r"\[PPT[_\s]?\d+(?:\s*[-–—~至,，、]\s*\d+)*\]", "", s, flags=re.IGNORECASE)
    s = re.sub(r"[`*]", "", s)
    s = re.sub(r"^(?:[（(]?\d+[)）.、]|[一二三四五六七八九十]+、)\s*", "", s.strip())
    s = re.sub(r"\s+", " ", s).strip(" -·：:;；。")
    return s[:48] + ("…" if len(s) > 48 else "")


def _is_noise_label(label: str) -> bool:
    if not label or len(label) < 2:
        return True
    cleaned = re.sub(r"[\s:：]+", "", label)
    return bool(_NOISE_NODE_RE.match(cleaned))


def _collect_topic_index(node: dict[str, Any], session_dir: str, out: list[tuple[str, str, float | None, int | None]]) -> None:
    name = str(node.get("name") or "").strip()
    if name:
        tsec = node.get("time_sec")
        snum = node.get("slide_num")
        out.append((
            name,
            session_dir,
            float(tsec) if isinstance(tsec, (int, float)) else None,
            int(snum) if isinstance(snum, int) else None,
        ))
    for ch in node.get("children") or []:
        if isinstance(ch, dict):
            _collect_topic_index(ch, session_dir, out)


def _sanitize_ai_tree(node: dict[str, Any], depth: int = 0) -> dict[str, Any] | None:
    """Clean LLM-generated mindmap tree: drop empty/noise nodes and normalize badges."""
    if not isinstance(node, dict):
        return None
    name = _strip_anchors_and_md(str(node.get("name") or ""))
    if depth > 0 and _is_noise_label(name):
        return None
    out: dict[str, Any] = {"name": name or "知识导图"}
    badge = str(node.get("badge") or "").strip()
    if badge in _ALLOWED_BADGES:
        out["badge"] = badge
    for k in ("time_sec", "slide_num", "session_dir"):
        if k in node and node[k] is not None:
            out[k] = node[k]
    raw_children = node.get("children")
    clean_children: list[dict[str, Any]] = []
    seen_names: set[str] = set()
    if isinstance(raw_children, list):
        for ch in raw_children:
            cleaned = _sanitize_ai_tree(ch, depth + 1)
            if cleaned and cleaned["name"] not in seen_names:
                seen_names.add(cleaned["name"])
                clean_children.append(cleaned)
    out["children"] = clean_children
    if depth == 0 and isinstance(node.get("arrows"), list):
        arrows: list[dict[str, str]] = []
        for arr in node["arrows"][:6]:
            if not isinstance(arr, dict):
                continue
            fn = str(arr.get("from_name") or "").strip()
            tn = str(arr.get("to_name") or "").strip()
            lb = str(arr.get("label") or "").strip()[:12]
            if fn and tn and fn != tn:
                arrows.append({"from_name": fn, "to_name": tn, "label": lb})
        if arrows:
            out["arrows"] = arrows
    return out


def _attach_session_links(node: dict[str, Any], topic_index: list[tuple[str, str, float | None, int | None]]) -> None:
    """Attach matching session_dir / time_sec / slide_num metadata onto LLM-generated mindmap nodes."""
    name = str(node.get("name") or "")
    if name and (not node.get("session_dir") or "time_sec" not in node):
        best: tuple[int, str, float | None, int | None] | None = None
        for label, sdir, tsec, snum in topic_index:
            if not label:
                continue
            # 精确包含优先，其次按 2 字以上关键词重叠度打分
            if label in name or name in label:
                score = len(label) * 2
            else:
                common = sum(1 for ch in set(label) if ch in name and "\u4e00" <= ch <= "\u9fff")
                if common < 2:
                    continue
                score = common
            if best is None or score > best[0]:
                best = (score, sdir, tsec, snum)
        if best is not None:
            if not node.get("session_dir") and best[1]:
                node["session_dir"] = best[1]
            if best[2] is not None and "time_sec" not in node:
                node["time_sec"] = best[2]
            if best[3] is not None and "slide_num" not in node:
                node["slide_num"] = best[3]
    for child in node.get("children") or []:
        if isinstance(child, dict):
            _attach_session_links(child, topic_index)


def _propagate_anchor(node: dict[str, Any]) -> None:
    for ch in node.get("children") or []:
        _propagate_anchor(ch)
        if "time_sec" not in node and "time_sec" in ch:
            node["time_sec"] = ch["time_sec"]
        if "slide_num" not in node and "slide_num" in ch:
            node["slide_num"] = ch["slide_num"]


def _build_structural_session_mindmap(root_title: str, md: str) -> dict[str, Any]:
    """Deterministic fallback parser that strips noise headings and keeps clean concept nodes."""
    root: dict[str, Any] = {"name": root_title, "children": []}
    if not md.strip():
        return root

    cur_h2: dict[str, Any] | None = None
    cur_h3: dict[str, Any] | None = None
    in_fence = False

    for raw_line in md.splitlines():
        line = raw_line.strip()
        if line.startswith("```"):
            in_fence = not in_fence
            continue
        if in_fence or not line or line == "---":
            continue

        hm = _HEADING_RE.match(line)
        if hm:
            level = len(hm.group(1))
            title = _strip_anchors_and_md(hm.group(2))
            if _is_noise_label(title):
                continue
            if level == 1:
                root["name"] = title
                continue
            node: dict[str, Any] = {"name": title, "children": [], **_extract_node_anchors(line)}
            if level == 2:
                root["children"].append(node)
                cur_h2 = node
                cur_h3 = None
            else:
                if cur_h2 is None:
                    cur_h2 = {"name": "核心内容", "children": []}
                    root["children"].append(cur_h2)
                cur_h2["children"].append(node)
                cur_h3 = node
            continue

        is_bullet = line.startswith(("- ", "* ")) or bool(re.match(r"^\d+\.\s+", line))
        if is_bullet or _BOLD_RE.search(line):
            target = cur_h3 or cur_h2
            if target is None:
                continue
            if len(target["children"]) >= 5:
                continue
            bm = _BOLD_RE.search(line)
            raw_label = bm.group(1) if bm else re.sub(r"^(?:[-*]|\d+\.)\s+", "", line)
            label = _strip_anchors_and_md(raw_label)
            if _is_noise_label(label):
                continue
            if any(ch.get("name") == label for ch in target["children"]):
                continue
            leaf: dict[str, Any] = {"name": label, **_extract_node_anchors(line)}
            target["children"].append(leaf)

    _propagate_anchor(root)
    return root


def _compress_notes_for_mindmap(md: str, *, max_chars: int = 36000) -> str:
    """Keep full coverage of long notes by condensing sections instead of truncating at 12k."""
    text = (md or "").strip()
    if len(text) <= max_chars:
        return text
    sections = re.split(r"(?m)(?=^#{1,3}\s+)", text)
    if len(sections) <= 1:
        half = max_chars // 2
        return text[:half] + "\n\n...（中段略）...\n\n" + text[-half:]
    per_sec = max(220, max_chars // max(1, len(sections)))
    chunks: list[str] = []
    for sec in sections:
        s = sec.strip()
        if not s:
            continue
        if len(s) <= per_sec:
            chunks.append(s)
            continue
        lines = [ln.strip() for ln in s.splitlines() if ln.strip()]
        kept = [lines[0]]
        for ln in lines[1:]:
            if ln.startswith(("#", "- ", "* ", "> ", "$$")) or "**" in ln or "公式" in ln or "结论" in ln or "易错" in ln:
                kept.append(ln)
        condensed = "\n".join(kept)
        if len(condensed) > per_sec:
            condensed = condensed[:per_sec] + "…"
        chunks.append(condensed)
    return "\n\n".join(chunks)[:max_chars]


def build_session_mindmap(
    session_dir: Path,
    notes_markdown: str | None = None,
    *,
    hub: Any | None = None,
    refresh: bool = False,
) -> dict[str, Any]:
    """Build a logical, exam-oriented session mindmap (AI-refined when ready, with local cache)."""
    meta = load_json_or(session_dir / "meta.json", {})
    root_title = str(meta.get("primary_title") or session_dir.name).strip()
    notes_file = session_dir / "notes" / "notes.md"
    md = notes_markdown if notes_markdown is not None else (
        read_text_flexible(notes_file) if notes_file.exists() else ""
    )

    fp = f"{len(md)}:{int(notes_file.stat().st_mtime) if notes_file.exists() else 0}"
    cache_file = session_dir / "notes" / "mindmap.json"
    if not refresh and notes_markdown is None and cache_file.exists():
        cached = load_json_or(cache_file, {})
        if isinstance(cached, dict) and cached.get("name") and cached.get("_fingerprint") == fp:
            return cached

    fallback_tree = _build_structural_session_mindmap(root_title, md)
    tree = fallback_tree

    if hub is not None and getattr(hub, "is_ready", False) and len(md.strip()) >= 120:
        topic_index: list[tuple[str, str, float | None, int | None]] = []
        _collect_topic_index(fallback_tree, str(session_dir), topic_index)
        try:
            system = (
                "你是大学理工/文史课程复习导图设计师。请将课堂笔记提炼为**真正能用于考前复习的知识思维导图**，严格输出合法 JSON。\n"
                "核心要求：\n"
                "1. **去流水账、按知识逻辑重组**：不要按“第几段/本段小结/课堂导入”照抄目录，要按「核心问题/概念 -> 分类/推导前提 -> 结论/判据/公式 -> 应用/易错对比」重组主干，前后重复提及的同一概念合并归位；\n"
                "2. **节点写干货结论**：不要写“特点分析”“按形状分类”这种空标题，直接写出核心判据、公式、优缺点对比（例如 `滚子从动件（耐磨·应用最广）`、`力锁合 vs 形锁合`）；\n"
                "3. **考点标签与跨分支关联**：关键节点可附 `\"badge\"`（仅限 `\"考点\"` / `\"公式\"` / `\"易错\"` / `\"推导\"` 之一，克制标注）；根节点可附 `\"arrows\"` 表示跨分支逻辑关联（如 `[{\"from_name\": \"节点A\", \"to_name\": \"节点B\", \"label\": \"决定/对比\"}]`，最多 4 条）；\n"
                "4. 结构限制：JSON 格式 `{\"name\": \"课次主题\", \"children\": [...], \"arrows\": [...]}`，深度 3~4 层，一级主干 3~6 个，每支下 2~5 个干货节点（单节点不超过 28 字）。"
            )
            user = f"课程主题：{root_title}\n\n笔记内容：\n{_compress_notes_for_mindmap(md, max_chars=36000)}"
            raw = hub._chat(system, user, max_tokens=2200, retries=1)
            cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", (raw or "").strip(), flags=re.IGNORECASE)
            m = re.search(r"\{[\s\S]*\}", cleaned)
            if m:
                parsed = json.loads(m.group(0))
                sanitized = _sanitize_ai_tree(parsed, 0)
                if sanitized and sanitized.get("children"):
                    _attach_session_links(sanitized, topic_index)
                    _propagate_anchor(sanitized)
                    tree = sanitized
        except Exception:
            pass

    tree["_fingerprint"] = fp
    if notes_markdown is None:
        try:
            cache_file.parent.mkdir(parents=True, exist_ok=True)
            cache_file.write_text(json.dumps(tree, indent=2, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass
    return tree


def _course_sessions_fingerprint(course_dir: Path) -> str:
    parts: list[str] = []
    for sess_dir in sorted(course_dir.iterdir()):
        if not sess_dir.is_dir():
            continue
        notes_file = sess_dir / "notes" / "notes.md"
        mtime = int(notes_file.stat().st_mtime) if notes_file.exists() else 0
        parts.append(f"{sess_dir.name}:{mtime}")
    return "|".join(parts)


def build_course_mindmap(
    course_dir: Path,
    *,
    hub: Any | None = None,
    refresh: bool = False,
) -> dict[str, Any]:
    """Build or load cached full-course knowledge tree aggregating all sessions."""
    cache_file = course_dir / "course_mindmap.json"
    fp = _course_sessions_fingerprint(course_dir)
    if not refresh and cache_file.exists():
        cached = load_json_or(cache_file, {})
        if isinstance(cached, dict) and cached.get("name") and cached.get("_fingerprint") == fp:
            return cached

    course_name = course_dir.name
    sessions_tree: list[dict[str, Any]] = []
    prompt_lines: list[str] = []
    topic_index: list[tuple[str, str, float | None, int | None]] = []

    for sess_dir in sorted(course_dir.iterdir()):
        if not sess_dir.is_dir():
            continue
        notes_file = sess_dir / "notes" / "notes.md"
        meta = load_json_or(sess_dir / "meta.json", {})
        sess_title = str(meta.get("primary_title") or sess_dir.name).strip()
        if notes_file.exists():
            sub = build_session_mindmap(sess_dir, hub=None)
            top_topics = []
            session_summary_parts = []
            for ch in (sub.get("children") or [])[:6]:
                ch_kids = [str(k.get("name") or "") for k in (ch.get("children") or [])[:4]]
                top_topics.append(
                    {
                        "name": ch["name"],
                        "session_dir": str(sess_dir),
                        "children": [
                            {
                                "name": k.get("name"),
                                "session_dir": str(sess_dir),
                                **{ak: av for ak, av in k.items() if ak in ("time_sec", "slide_num")},
                            }
                            for k in (ch.get("children") or [])[:4]
                        ],
                        **{k: v for k, v in ch.items() if k in ("time_sec", "slide_num")},
                    }
                )
                if ch_kids:
                    session_summary_parts.append(f"{ch['name']}({', '.join(ch_kids)})")
                else:
                    session_summary_parts.append(str(ch["name"]))
            sessions_tree.append(
                {"name": sess_title[:32], "session_dir": str(sess_dir), "children": top_topics}
            )
            _collect_topic_index(sub, str(sess_dir), topic_index)
            topic_index.append((sess_title[:32], str(sess_dir), None, None))
            prompt_lines.append(f"- {sess_title}: " + "；".join(session_summary_parts))

    tree: dict[str, Any] = {"name": course_name, "children": sessions_tree, "_fingerprint": fp}

    if hub is not None and getattr(hub, "is_ready", False) and prompt_lines:
        try:
            system = (
                "你是大学学科知识体系架构师。请将同一门课程多节课的核心知识点整合为一棵**用于期末总复习的课程知识图谱**，严格只输出合法 JSON。\n"
                "核心要求：\n"
                "1. **打破周次流水账**：不要按“第1周/第2周”列清单，要按学科核心知识模块重组 4~7 个一级主干；\n"
                "2. **节点有干货、有对比**：每个知识点尽量带上核心判据、公式结论或应用场景，避免空洞名词；\n"
                "3. **考点与跨章关联**：核心知识点可附 `\"badge\"`（仅限 `\"考点\"`/`\"公式\"`/`\"易错\"`/`\"推导\"`），根节点可附 `\"arrows\"`（最多 5 条，标出跨模块前置依赖或对比关系）；\n"
                "4. 结构限制：深度 3~4 层，单节点不超过 24 字。"
            )
            user = f"课程：《{course_name}》\n各课次核心知识摘要：\n" + "\n".join(prompt_lines[:30])
            raw = hub._chat(system, user, max_tokens=2600, retries=1)
            cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", (raw or "").strip(), flags=re.IGNORECASE)
            m = re.search(r"\{[\s\S]*\}", cleaned)
            if m:
                parsed = json.loads(m.group(0))
                sanitized = _sanitize_ai_tree(parsed, 0)
                if sanitized and sanitized.get("children"):
                    _attach_session_links(sanitized, topic_index)
                    _propagate_anchor(sanitized)
                    sanitized["_fingerprint"] = fp
                    tree = sanitized
        except Exception:
            pass

    try:
        cache_file.write_text(json.dumps(tree, indent=2, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass
    return tree
