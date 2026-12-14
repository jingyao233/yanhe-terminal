"""ASR artifact cleanup (D02) and deterministic academic homophone correction (D03)."""

from __future__ import annotations

import json

from yanhe_engine.kernel.jsonio import load_json_or
import re
from pathlib import Path
from typing import Any

# Emoji & pictograph Unicode blocks commonly emitted by SenseVoice
_EMOJI_RE = re.compile(
    "["
    "\U0001F300-\U0001F5FF"
    "\U0001F600-\U0001F64F"
    "\U0001F680-\U0001F6FF"
    "\U0001F700-\U0001F77F"
    "\U0001F900-\U0001F9FF"
    "\U0001FA70-\U0001FAFF"
    "\u2600-\u26FF"
    "\u2700-\u27BF"
    "]+",
    flags=re.UNICODE,
)

# Hiragana, Katakana, Hangul hallucinations on coughs/page-turns
_FOREIGN_KANA_HANGUL_RE = re.compile(r"[\u3040-\u309F\u30A0-\u30FF\uAC00-\uD7AF]+")

# SenseVoice special tags like <|zh|><|NEUTRAL|><|Speech|>
_SPECIAL_TAG_RE = re.compile(r"<\|[^|]+\|>")

_WHITESPACE_RE = re.compile(r"\s+")


def clean_asr_text(
    text: str,
    *,
    remove_emoji: bool = True,
    remove_foreign_kana: bool = True,
) -> str:
    """Remove SenseVoice emojis, special tags, and stray Japanese/Korean hallucinations (D02)."""
    cleaned = _SPECIAL_TAG_RE.sub("", text)
    if remove_emoji:
        cleaned = _EMOJI_RE.sub("", cleaned)
    if remove_foreign_kana:
        cleaned = _FOREIGN_KANA_HANGUL_RE.sub("", cleaned)
    cleaned = _WHITESPACE_RE.sub(" ", cleaned).strip()
    return cleaned


class TermGlossary:
    """Deterministic terminology normaliser applied after AI proofreading.

    ASR and the LLM both tend to leave domain terms that "look like real words" untouched
    (e.g. 中止密码子 instead of 终止密码子).  A small curated glossary guarantees those get
    fixed; users can extend it with ``download/_models/glossary.json`` (wrong -> right).
    """

    def __init__(self, mapping: dict[str, str] | None = None) -> None:
        self.mapping: dict[str, str] = {k: v for k, v in (mapping or {}).items() if k and v}
        # Longest wrong-form first so "中止密码子" wins over "中止子"/"密码子".
        self._ordered = sorted(self.mapping.items(), key=lambda kv: len(kv[0]), reverse=True)

    @classmethod
    def load_with_builtin(
        cls,
        custom_path: Path | None = None,
        course_glossary_path: Path | None = None,
    ) -> TermGlossary:
        builtin_path = Path(__file__).resolve().parent.parent / "data" / "glossary_builtin.json"
        merged: dict[str, str] = {}
        for src_path in (builtin_path, custom_path, course_glossary_path):
            if not src_path or not src_path.exists():
                continue
            data = load_json_or(src_path, {})
            if not isinstance(data, dict):
                continue
            for key, value in data.items():
                if isinstance(value, list):
                    for wrong in value:
                        if isinstance(wrong, str) and wrong.strip():
                            merged[wrong.strip()] = str(key)
                elif isinstance(value, str) and value.strip():
                    merged[key] = value.strip()
        return cls(merged)

    @staticmethod
    def load_course_glossary(course_glossary_path: Path) -> dict[str, list[str]]:
        """Read course-level glossary.json as {standard_term: [wrong_variants...]}."""
        if not course_glossary_path.exists():
            return {}
        raw = load_json_or(course_glossary_path, {})
        if not isinstance(raw, dict):
            return {}
        out: dict[str, list[str]] = {}
        for k, v in raw.items():
            term = str(k).strip()
            if not term:
                continue
            if isinstance(v, list):
                out[term] = list(dict.fromkeys(str(x).strip() for x in v if str(x).strip()))
            elif isinstance(v, str) and v.strip():
                # 兼容 wrong->right 写法时转为 standard->[wrong]
                std = v.strip()
                out.setdefault(std, [])
                if term not in out[std]:
                    out[std].append(term)
        return out

    @staticmethod
    def save_course_glossary(course_glossary_path: Path, data: dict[str, list[str]]) -> dict[str, list[str]]:
        clean: dict[str, list[str]] = {}
        for k, v in (data or {}).items():
            term = str(k).strip()
            if not term:
                continue
            variants = list(dict.fromkeys(str(x).strip() for x in (v or []) if str(x).strip()))
            clean[term] = variants
        course_glossary_path.parent.mkdir(parents=True, exist_ok=True)
        course_glossary_path.write_text(
            json.dumps(clean, indent=2, ensure_ascii=False), encoding="utf-8"
        )
        return clean

    @classmethod
    def merge_course_hotwords(
        cls,
        course_glossary_path: Path,
        hotwords: list[str],
        *,
        max_new: int = 20,
    ) -> dict[str, list[str]]:
        """Incrementally seed high-confidence course hotwords into glossary.json without overwriting user edits."""
        cur = cls.load_course_glossary(course_glossary_path)
        added = 0
        for raw in hotwords or []:
            term = str(raw).strip()
            if len(term) < 2 or term in cur:
                continue
            cur[term] = []
            added += 1
            if added >= max_new:
                break
        if added > 0 or not course_glossary_path.exists():
            return cls.save_course_glossary(course_glossary_path, cur)
        return cur

    def apply(self, text: str) -> tuple[str, list[tuple[str, str]]]:
        """Apply longest-match terminology replacement; returns (corrected, applied_pairs)."""
        if not self.mapping or not text:
            return text, []
        applied: list[tuple[str, str]] = []
        result = text
        for wrong, right in self._ordered:
            if wrong in result:
                result = result.replace(wrong, right)
                applied.append((wrong, right))
        return result, applied


class HomophoneCorrector:
    """Deterministic local academic homophone dictionary corrector (D03)."""

    def __init__(self, mapping: dict[str, str] | None = None) -> None:
        self.mapping: dict[str, str] = dict(mapping or {})

    @classmethod
    def load_with_builtin(cls, custom_path: Path | None = None) -> HomophoneCorrector:
        builtin_path = Path(__file__).resolve().parent.parent / "data" / "homophones_builtin.json"
        merged: dict[str, str] = {}
        if builtin_path.exists():
            data = load_json_or(builtin_path, {})
            if isinstance(data, dict):
                merged.update(data)
        if custom_path and custom_path.exists():
            data = load_json_or(custom_path, {})
            if isinstance(data, dict):
                merged.update(data)
        return cls(merged)

    def apply(self, text: str) -> tuple[str, list[tuple[str, str]]]:
        """Apply longest-match deterministic replacements; returns (corrected, applied_pairs)."""
        if not self.mapping or not text:
            return text, []
        applied: list[tuple[str, str]] = []
        result = text
        for wrong in sorted(self.mapping.keys(), key=len, reverse=True):
            right = self.mapping[wrong]
            if wrong in result:
                result = result.replace(wrong, right)
                applied.append((wrong, right))
        return result, applied


_CHINESE_RUN_RE = re.compile(r"[\u4e00-\u9fff]{3,}")
_PURE_CHINESE_RE = re.compile(r"^[\u4e00-\u9fff]{3,8}$")


class HotwordHomophoneCorrector:
    """Dynamic per-lecture PPT hotword homophone corrector powered by pypinyin."""

    def __init__(self, hotwords: list[str] | None = None) -> None:
        self.terms: list[str] = []
        self._by_len: dict[int, dict[tuple[str, ...], str]] = {}
        try:
            from pypinyin import Style, lazy_pinyin  # type: ignore

            seen: set[str] = set()
            for raw in hotwords or []:
                term = str(raw).strip()
                if not _PURE_CHINESE_RE.match(term) or term in seen:
                    continue
                seen.add(term)
                py_key = tuple(lazy_pinyin(term, style=Style.NORMAL))
                if len(py_key) == len(term):
                    self.terms.append(term)
                    self._by_len.setdefault(len(term), {}).setdefault(py_key, term)
            self._lengths = sorted(self._by_len.keys(), reverse=True)
            self._lazy_pinyin = lazy_pinyin
            self._style_normal = Style.NORMAL
        except Exception:
            self._lengths = []
            self._lazy_pinyin = None
            self._style_normal = None

    def apply(self, text: str) -> tuple[str, list[tuple[str, str]]]:
        """Replace contiguous Chinese slices that match a PPT hotword's pinyin."""
        if not self._lengths or not self._lazy_pinyin or not text:
            return text, []

        applied: list[tuple[str, str]] = []

        def _replace_run(match: re.Match[str]) -> str:
            run = match.group(0)
            n = len(run)
            if n < self._lengths[-1]:
                return run
            py_seq = tuple(self._lazy_pinyin(run, style=self._style_normal))
            if len(py_seq) != n:
                return run

            chars = list(run)
            i = 0
            while i < n:
                replaced = False
                for tlen in self._lengths:
                    if i + tlen > n:
                        continue
                    target = self._by_len[tlen].get(py_seq[i : i + tlen])
                    if target is not None:
                        orig = "".join(chars[i : i + tlen])
                        if orig != target:
                            chars[i : i + tlen] = list(target)
                            applied.append((orig, target))
                        i += tlen
                        replaced = True
                        break
                if not replaced:
                    i += 1
            return "".join(chars)

        result = _CHINESE_RUN_RE.sub(_replace_run, text)
        return result, applied


_TWO_CHAR_RUN_RE = re.compile(r"[\u4e00-\u9fff]{2,}")
_SLIDE_CHINESE_TERM_RE = re.compile(r"^[\u4e00-\u9fff]{2,8}$")

# High-frequency everyday 2-char words that must never be overwritten by 2-char slide terms.
_TWO_CHAR_SAFEGUARD = frozenset(
    {
        "公式", "方法", "问题", "时间", "可以", "已经", "因为", "所以", "然后", "就是",
        "这个", "那个", "什么", "没有", "不是", "如果", "但是", "虽然", "而且", "或者",
        "以及", "因此", "于是", "由于", "关于", "对于", "通过", "进行", "需要", "应该",
        "能够", "觉得", "知道", "看到", "发现", "说明", "表示", "代表", "意思", "情况",
        "过程", "结果", "原因", "条件", "特点", "作用", "意义", "内容", "部分", "主要",
        "重要", "基本", "一般", "通常", "比较", "非常", "很多", "一些", "一个", "两个",
        "大家", "我们", "你们", "他们", "自己", "这里", "那里", "现在", "以前", "以后",
        "今天", "明天", "下面", "上面", "前面", "后面", "里面", "外面", "左右", "之间",
        "开始", "结束", "继续", "完成", "出现", "产生", "形成", "变化", "增加", "减少",
        "注意", "比如", "例如", "假设", "其实", "当然", "确实", "可能", "一定", "必须",
    }
)


def _fuzzy_pinyin_syllable(py: str) -> str:
    """Normalize common Chinese dialect/ASR confusions (flat/retroflex, nasal, n/l)."""
    s = py.lower()
    if s.startswith(("zh", "ch", "sh")):
        s = s[0] + s[2:]
    elif s.startswith("l"):
        s = "n" + s[1:]
    if s.endswith("iang"):
        s = s[:-4] + "ian"
    elif s.endswith("uang"):
        s = s[:-4] + "uan"
    elif s.endswith("ing"):
        s = s[:-3] + "in"
    elif s.endswith("eng"):
        s = s[:-3] + "en"
    return s


class SlideAlignedCorrector:
    """Time-windowed PPT-to-ASR cross-verification corrector (exact + fuzzy pinyin + rapidfuzz)."""

    def __init__(
        self,
        slide_contexts: list[dict[str, Any]] | None = None,
        *,
        padding_sec: float = 25.0,
        fuzzy_threshold: float = 86.0,
    ) -> None:
        self.padding_sec = max(0.0, float(padding_sec))
        self.fuzzy_threshold = float(fuzzy_threshold)
        self._entries: list[dict[str, Any]] = []
        try:
            from pypinyin import Style, lazy_pinyin  # type: ignore

            self._lazy_pinyin = lazy_pinyin
            self._style_normal = Style.NORMAL
        except Exception:
            self._lazy_pinyin = None
            self._style_normal = None

        try:
            from rapidfuzz import fuzz  # type: ignore

            self._fuzz_ratio = fuzz.ratio
        except Exception:
            self._fuzz_ratio = None

        if not self._lazy_pinyin:
            return

        for idx, ctx in enumerate(slide_contexts or [], start=1):
            slide_id = str(ctx.get("slide_id") or f"slide_{idx:03d}")
            raw_windows = ctx.get("windows")
            windows: list[tuple[float, float]] = []
            if isinstance(raw_windows, list) and raw_windows:
                for w in raw_windows:
                    try:
                        ws, we = float(w[0]), float(w[1])
                        windows.append((ws, max(ws, we)))
                    except Exception:
                        continue
            if not windows:
                try:
                    ws = float(ctx.get("start", 0.0))
                    we = max(ws, float(ctx.get("end", ws)))
                    windows.append((ws, we))
                except Exception:
                    continue

            raw_terms = ctx.get("terms") or []
            if not raw_terms and ctx.get("text"):
                from yanhe_engine.pipeline.ppt_filter import extract_slide_terms

                raw_terms = extract_slide_terms(str(ctx.get("text", "")))

            term_items: list[dict[str, Any]] = []
            seen: set[str] = set()
            for raw in raw_terms:
                term = str(raw).strip()
                if not _SLIDE_CHINESE_TERM_RE.match(term) or term in seen or term in _TWO_CHAR_SAFEGUARD:
                    continue
                py_seq = tuple(self._lazy_pinyin(term, style=self._style_normal))
                if len(py_seq) != len(term):
                    continue
                seen.add(term)
                fuzzy_seq = tuple(_fuzzy_pinyin_syllable(p) for p in py_seq)
                term_items.append(
                    {
                        "term": term,
                        "len": len(term),
                        "py": py_seq,
                        "fuzzy": fuzzy_seq,
                        "py_str": " ".join(py_seq),
                        "fuzzy_str": " ".join(fuzzy_seq),
                    }
                )
            if term_items:
                self._entries.append(
                    {"slide_id": slide_id, "windows": windows, "terms": term_items}
                )

    def _active_terms(self, start_sec: float, end_sec: float) -> dict[int, list[dict[str, Any]]]:
        """Collect terms from slides visible during [start_sec - pad, end_sec + pad]."""
        lo = start_sec - self.padding_sec
        hi = max(start_sec, end_sec) + self.padding_sec
        by_len: dict[int, dict[str, dict[str, Any]]] = {}
        for entry in self._entries:
            if not any(we >= lo and ws <= hi for ws, we in entry["windows"]):
                continue
            sid = entry["slide_id"]
            for item in entry["terms"]:
                tlen = item["len"]
                bucket = by_len.setdefault(tlen, {})
                existing = bucket.get(item["term"])
                if existing is None:
                    bucket[item["term"]] = {**item, "slide_ids": [sid]}
                elif sid not in existing["slide_ids"]:
                    existing["slide_ids"].append(sid)
        return {tlen: list(bucket.values()) for tlen, bucket in by_len.items()}

    def _score_candidate(
        self,
        cand_py: tuple[str, ...],
        cand_fuzzy: tuple[str, ...],
        item: dict[str, Any],
    ) -> tuple[str, float] | None:
        tlen = item["len"]
        if cand_py == item["py"]:
            return "exact_pinyin", 100.0
        if tlen == 2:
            # 2-char terms only fire when fuzzy pinyin matches syllable-for-syllable AND >=1 syllable is exact
            if cand_fuzzy == item["fuzzy"] and (
                cand_py[0] == item["py"][0] or cand_py[1] == item["py"][1]
            ):
                return "fuzzy_pinyin", 93.0
            return None
        if cand_fuzzy == item["fuzzy"]:
            return "fuzzy_pinyin", 95.0
        if self._fuzz_ratio is None:
            return None
        # Require first syllable fuzzy match to avoid wild cross-word substitutions
        if cand_fuzzy[0] != item["fuzzy"][0]:
            return None
        cand_f_str = " ".join(cand_fuzzy)
        cand_p_str = " ".join(cand_py)
        f_score = float(self._fuzz_ratio(cand_f_str, item["fuzzy_str"]))
        p_score = float(self._fuzz_ratio(cand_p_str, item["py_str"]))
        blended = 0.65 * f_score + 0.35 * p_score
        if blended >= self.fuzzy_threshold:
            return "fuzzy_pinyin", round(blended, 1)
        return None

    def correct_segment(
        self,
        text: str,
        start_sec: float,
        end_sec: float,
    ) -> tuple[str, list[dict[str, Any]]]:
        """Correct a single transcript segment using only slides active in its time window."""
        if not self._entries or not self._lazy_pinyin or not text:
            return text, []
        active = self._active_terms(start_sec, end_sec)
        if not active:
            return text, []
        lengths = sorted(active.keys(), reverse=True)
        min_len = lengths[-1]
        fixes: list[dict[str, Any]] = []

        def _replace_run(match: re.Match[str]) -> str:
            run = match.group(0)
            n = len(run)
            if n < min_len:
                return run
            py_seq = tuple(self._lazy_pinyin(run, style=self._style_normal))
            if len(py_seq) != n:
                return run
            fuzzy_seq = tuple(_fuzzy_pinyin_syllable(p) for p in py_seq)

            chars = list(run)
            i = 0
            while i < n:
                best_hit: tuple[int, dict[str, Any], str, float] | None = None
                for tlen in lengths:
                    if i + tlen > n:
                        continue
                    orig_slice = "".join(chars[i : i + tlen])
                    if tlen == 2 and orig_slice in _TWO_CHAR_SAFEGUARD:
                        continue
                    c_py = py_seq[i : i + tlen]
                    c_fz = fuzzy_seq[i : i + tlen]
                    for item in active[tlen]:
                        if orig_slice == item["term"]:
                            best_hit = (tlen, item, "already_exact", 101.0)
                            break
                        scored = self._score_candidate(c_py, c_fz, item)
                        if scored is None:
                            continue
                        mtype, score = scored
                        if best_hit is None or score > best_hit[3]:
                            best_hit = (tlen, item, mtype, score)
                    if best_hit and best_hit[3] >= 100.0:
                        break
                if best_hit is not None:
                    tlen, item, mtype, score = best_hit
                    if mtype != "already_exact":
                        orig = "".join(chars[i : i + tlen])
                        chars[i : i + tlen] = list(item["term"])
                        fixes.append(
                            {
                                "orig": orig,
                                "fixed": item["term"],
                                "slide_ids": list(item["slide_ids"]),
                                "match_type": mtype,
                                "score": score,
                            }
                        )
                    i += tlen
                else:
                    i += 1
            return "".join(chars)

        result = _TWO_CHAR_RUN_RE.sub(_replace_run, text)
        return result, fixes

    def apply_to_segments(self, segments: list[dict[str, Any]]) -> tuple[int, list[dict[str, Any]]]:
        """Apply time-aligned PPT cross-correction across segments; returns (fix_count, details)."""
        if not self._entries or not segments:
            return 0, []
        total_fixes = 0
        details: list[dict[str, Any]] = []
        for seg in segments:
            text = str(seg.get("text", ""))
            if not text:
                continue
            start_s = float(seg.get("start", seg.get("start_sec", 0.0)) or 0.0)
            end_s = float(seg.get("end", seg.get("end_sec", start_s + 3.0)) or (start_s + 3.0))
            fixed, seg_fixes = self.correct_segment(text, start_s, end_s)
            if fixed != text:
                seg["text"] = fixed
            if seg_fixes:
                existing = list(seg.get("ppt_aligned_fixes") or [])
                existing.extend(seg_fixes)
                seg["ppt_aligned_fixes"] = existing
                total_fixes += len(seg_fixes)
                details.extend(seg_fixes)
        return total_fixes, details
