"""Single-session & full-course interactive mindmap builder (Stage 23B)."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from yanhe_engine.kernel.jsonio import load_json_or, read_text_flexible

_HEADING_RE = re.compile(r"^(#{1,3})\s+(.+)$")
_TIME_RE = re.compile(r"\[(\d{1,3}):(\d{2})\]")
_SLIDE_RE = re.compile(r"\[PPT[_\s]?(\d+)\]", re.IGNORECASE)
_BOLD_RE = re.compile(r"\*\*([^*]{2,40})\*\*")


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
    s = re.sub(r"\s+", " ", s).strip(" -·：:")
    return s[:36] + ("…" if len(s) > 36 else "")


def build_session_mindmap(session_dir: Path, notes_markdown: str | None = None) -> dict[str, Any]:
    """Parse a session's markdown notes into a hierarchical tree with seekable anchors."""
    meta = load_json_or(session_dir / "meta.json", {})
    root_title = str(meta.get("primary_title") or session_dir.name).strip()
    md = notes_markdown if notes_markdown is not None else (
        read_text_flexible(session_dir / "notes" / "notes.md")
        if (session_dir / "notes" / "notes.md").exists()
        else ""
    )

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
            if not title:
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
                    cur_h2 = {"name": "核心要点", "children": []}
                    root["children"].append(cur_h2)
                cur_h2["children"].append(node)
                cur_h3 = node
            continue

        # 提取列表项或加粗核心概念作为叶子节点
        is_bullet = line.startswith(("- ", "* ")) or bool(re.match(r"^\d+\.\s+", line))
        if is_bullet or _BOLD_RE.search(line):
            target = cur_h3 or cur_h2
            if target is None:
                cur_h2 = {"name": "核心要点", "children": []}
                root["children"].append(cur_h2)
                target = cur_h2
            if len(target["children"]) >= 6:
                continue
            bm = _BOLD_RE.search(line)
            label = _strip_anchors_and_md(bm.group(1) if bm else re.sub(r"^(?:[-*]|\d+\.)\s+", "", line))
            if not label or len(label) < 2:
                continue
            leaf: dict[str, Any] = {"name": label, **_extract_node_anchors(line)}
            target["children"].append(leaf)

    # 补充挂载节点自身的时间戳（若父节点未标锚点则继承首个子节点）
    def _propagate_anchor(node: dict[str, Any]) -> None:
        for ch in node.get("children") or []:
            _propagate_anchor(ch)
            if "time_sec" not in node and "time_sec" in ch:
                node["time_sec"] = ch["time_sec"]
            if "slide_num" not in node and "slide_num" in ch:
                node["slide_num"] = ch["slide_num"]

    _propagate_anchor(root)
    return root


def _course_sessions_fingerprint(course_dir: Path) -> str:
    parts: list[str] = []
    for sess_dir in sorted(course_dir.iterdir()):
        if not sess_dir.is_dir():
            continue
        notes_file = sess_dir / "notes" / "notes.md"
        mtime = int(notes_file.stat().st_mtime) if notes_file.exists() else 0
        parts.append(f"{sess_dir.name}:{mtime}")
    return "|".join(parts)


def _attach_session_links(node: dict[str, Any], topic_index: list[tuple[str, str, float | None, int | None]]) -> None:
    """Attach matching session_dir / time_sec / slide_num metadata onto LLM-generated mindmap nodes."""
    name = str(node.get("name") or "")
    if name and not node.get("session_dir"):
        best: tuple[int, str, float | None, int | None] | None = None
        for label, sdir, tsec, snum in topic_index:
            if not label:
                continue
            if label in name or name in label:
                score = len(label)
                if best is None or score > best[0]:
                    best = (score, sdir, tsec, snum)
        if best is not None:
            node["session_dir"] = best[1]
            if best[2] is not None and "time_sec" not in node:
                node["time_sec"] = best[2]
            if best[3] is not None and "slide_num" not in node:
                node["slide_num"] = best[3]
    for child in node.get("children") or []:
        if isinstance(child, dict):
            _attach_session_links(child, topic_index)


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
            sub = build_session_mindmap(sess_dir)
            top_topics = [
                {"name": ch["name"], "session_dir": str(sess_dir), **{k: v for k, v in ch.items() if k in ("time_sec", "slide_num")}}
                for ch in (sub.get("children") or [])[:6]
            ]
            sessions_tree.append(
                {"name": sess_title[:32], "session_dir": str(sess_dir), "children": top_topics}
            )
            topic_index.append((sess_title[:32], str(sess_dir), None, None))
            for ch in top_topics:
                topic_index.append((str(ch.get("name") or ""), str(sess_dir), ch.get("time_sec"), ch.get("slide_num")))
            prompt_lines.append(f"- {sess_title}: " + "、".join(c["name"] for c in top_topics))

    tree: dict[str, Any] = {"name": course_name, "children": sessions_tree, "_fingerprint": fp}

    if hub is not None and getattr(hub, "is_ready", False) and prompt_lines:
        try:
            system = (
                "你是大学课程知识图谱整理专家。请将同一门课程多节课的大纲整合为一棵清晰的 JSON 树状思维导图。\n"
                "严格只输出合法 JSON 对象，格式：{\"name\": \"课程名\", \"children\": [{\"name\": \"核心主题\", \"children\": [{\"name\": \"知识点\"}]}]}，\n"
                "最多 3 层，一级主题 4~7 个，每个主题下 3~6 个精炼知识点（不超过 18 字）。"
            )
            user = f"课程：《{course_name}》\n各课次大纲：\n" + "\n".join(prompt_lines[:30])
            raw = hub._chat(system, user, max_tokens=1800, retries=1)
            cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", (raw or "").strip(), flags=re.IGNORECASE)
            m = re.search(r"\{[\s\S]*\}", cleaned)
            if m:
                parsed = json.loads(m.group(0))
                if isinstance(parsed, dict) and parsed.get("name") and isinstance(parsed.get("children"), list):
                    _attach_session_links(parsed, topic_index)
                    parsed["_fingerprint"] = fp
                    tree = parsed
        except Exception:
            pass

    try:
        cache_file.write_text(json.dumps(tree, indent=2, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass
    return tree
