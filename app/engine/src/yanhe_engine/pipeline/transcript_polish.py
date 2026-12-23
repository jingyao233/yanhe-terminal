"""Deterministic transcript post-processing (D02/D03) and LLM-proofread helpers.

This module is deliberately free of network / model calls so that every quality rule can be
unit-tested.  It provides:

* Traditional -> Simplified conversion with a curated lecture-domain table.
* Punctuation repair (double punctuation, half-width punctuation between CJK, comma spam).
* Disfluency cleanup (repeated fillers, ASR replacement chars, prompt echoes).
* Sentence splitting / paragraph assembly for human-readable ``transcript_cleaned.txt``.
* Window building + timestamp re-alignment for the paragraph-level LLM proofreader.
* A quality gate that rejects hallucinated, truncated or content-dropping model output.
"""

from __future__ import annotations

import itertools
import math
import re
from collections.abc import Iterable, Sequence
from typing import Any

# ---------------------------------------------------------------------------
# Traditional -> Simplified
# ---------------------------------------------------------------------------

# Curated table: each token is exactly one traditional/simplified character pair.  Only
# characters whose conversion is unambiguous are listed (e.g. 著/乾/瞭 are intentionally absent
# because their simplified mapping depends on the word they belong to).
_T2S_TOKENS = ["圖图", "網网", "訓训", "練练", "學学", "體体", "點点", "線线", "經经", "過过", "現现", "實实", "與与", "為为", "這这", "個个", "說说", "對对", "關关", "係系", "計计", "機机", "問问", "題题", "義义", "術术", "發发", "開开", "動动", "畫画", "張张", "頁页", "講讲", "課课", "節节", "時时", "間间", "據据", "庫库", "別别", "斷断", "絡络", "項项", "狀状", "態态", "專专", "業业", "統统", "標标", "準准", "規规", "範范", "質质", "檢检", "測测", "試试", "驗验", "證证", "轉转", "換换", "傳传", "遞递", "認认", "識识", "類类", "語语", "讀读", "寫写", "聽听", "聲声", "頻频", "譜谱", "訊讯", "號号", "輸输", "鏈链", "資资", "檔档", "夾夹", "錄录", "製制", "備备", "刪删", "確确", "執执", "進进", "錯错", "誤误", "異异", "復复", "環环", "設设", "選选", "顯显", "顏颜", "邊边", "寬宽", "細细", "總总", "結结", "複复", "雜杂", "簡简", "單单", "難难", "雙双", "應应", "該该", "讓让", "從从", "於于", "們们", "稱称", "謂谓", "詞词", "譯译", "註注", "釋释", "碼码", "編编", "輯辑", "裝装", "載载", "匯汇", "導导", "蹤踪", "構构", "儲储", "憶忆", "處处", "觀观", "論论", "積积", "極极", "數数", "變变", "隨随", "幾几", "陣阵", "組组", "織织", "遺遗", "療疗", "診诊", "藥药", "劑剂", "臨临", "衛卫", "營营", "養养", "維维", "還还", "鹼碱", "濃浓", "澱淀", "鏡镜", "樹树", "棧栈", "歸归", "簽签", "權权", "戶户", "賬账", "務务", "雲云", "屬属", "參参", "詢询", "銷销", "閉闭", "鈕钮", "籤签", "縮缩", "暫暂", "覽览", "連连", "衝冲", "疊叠", "壓压", "軟软", "電电", "腦脑", "盤盘", "記记", "鍵键", "螢萤", "麥麦", "風风", "溫温", "縣县", "幣币", "廠厂", "廣广", "灣湾", "億亿", "眾众", "醫医", "護护", "習习", "圓圆", "場场", "塊块", "壞坏", "夠够", "奧奥", "婦妇", "媽妈", "孫孙", "寧宁", "寶宝", "島岛", "嶺岭", "帶带", "幫帮", "幹干", "廳厅", "彈弹", "徵征", "徑径", "懷怀", "戰战", "捨舍", "掃扫", "掛挂", "採采", "揚扬", "損损", "搖摇", "搶抢", "攜携", "敗败", "敘叙", "敵敌", "斂敛", "斬斩", "昇升", "暈晕", "曆历", "書书", "會会", "東东", "條条", "來来", "楊杨", "槍枪", "樓楼", "歐欧", "歲岁", "歷历", "殺杀", "殼壳", "毀毁", "氣气", "漢汉", "湯汤", "滬沪", "滾滚", "滿满", "漁渔", "潔洁", "濟济", "災灾", "烏乌", "無无", "煩烦", "熱热", "爐炉", "愛爱", "爺爷", "牆墙", "獨独", "獲获", "瑪玛", "瓊琼", "產产", "畢毕", "當当", "盡尽", "監监", "矯矫", "礎础", "禮礼", "種种", "穩稳", "窮穷", "竊窃", "競竞", "筆笔", "築筑", "籃篮", "籌筹", "籠笼", "糧粮", "紀纪", "約约", "級级", "紙纸", "紅红", "紡纺", "終终", "絕绝", "絲丝", "綁绑", "綠绿", "綱纲", "緊紧", "緒绪", "緣缘", "績绩", "繳缴", "續续", "纜缆", "罷罢", "肅肃", "腳脚", "臉脸", "舉举", "舊旧", "艙舱", "藝艺", "蘭兰", "蟲虫", "補补", "規规", "視视", "親亲", "覺觉", "訂订", "討讨", "託托", "訪访", "評评", "詳详", "誇夸", "誠诚", "誰谁", "調调", "談谈", "請请", "諸诸", "謝谢", "議议", "豐丰", "貝贝", "負负", "財财", "貢贡", "貧贫", "貨货", "販贩", "貪贪", "責责", "貴贵", "買买", "貸贷", "費费", "貼贴", "貿贸", "賈贾", "賓宾", "賜赐", "賞赏", "賣卖", "賭赌", "購购", "賽赛", "贊赞", "贈赠", "贏赢", "趙赵", "趕赶", "趨趋", "跡迹", "踐践", "車车", "軌轨", "軍军", "較较", "輕轻", "輛辆", "輝辉", "轄辖", "轟轰", "輔辅", "辦办", "辭辞", "農农", "迴回", "週周", "遊游", "運运", "達达", "違违", "遠远", "適适", "遲迟", "遷迁", "邏逻", "郵邮", "鄉乡", "鑰钥", "鎮镇", "長长", "門门", "閃闪", "閏闰", "閑闲", "閣阁", "閱阅", "陽阳", "陰阴", "陳陈", "陸陆", "隊队", "階阶", "險险", "隱隐", "雖虽", "雞鸡", "離离", "霧雾", "靈灵", "靜静", "韓韩", "響响", "頂顶", "順顺", "須须", "預预", "頌颂", "領领", "頭头", "顆颗", "額额", "願愿", "顧顾", "飛飞", "飯饭", "飲饮", "館馆", "馬马", "駕驾", "驚惊", "髮发", "鬧闹", "魚鱼", "鳥鸟", "鳳凤", "鴨鸭", "鴻鸿", "鵝鹅", "鷹鹰", "麗丽", "黃黄", "黨党", "龍龙", "龜龟", "師师", "報报", "臺台", "裏里", "裡里", "麼么", "唸念", "佔占", "僱雇", "傢家", "妳你"]


def _build_t2s_table() -> dict[str, str]:
    table: dict[str, str] = {}
    for token in _T2S_TOKENS:
        if len(token) != 2:
            raise ValueError(f"非法繁简对照项: {token!r}")
        traditional, simplified = token[0], token[1]
        if traditional == simplified:
            continue
        table[traditional] = simplified
    return table


_T2S_TABLE = _build_t2s_table()
_TRADITIONAL_CHARS = frozenset(_T2S_TABLE)

# Word-level fixes that character mapping cannot express.
_T2S_WORD_FIXES = (
    ("網際網路", "互联网"),
    ("網路", "网络"),
    ("網頁", "网页"),
    ("伺服器", "服务器"),
    ("資料庫", "数据库"),
    ("演算法", "算法"),
    ("軟體", "软件"),
    ("硬體", "硬件"),
    ("程式", "程序"),
    ("檔案", "文件"),
    ("解析度", "分辨率"),
    ("記憶體", "内存"),
    ("隨機", "随机"),
    ("機率", "概率"),
    ("機率密度", "概率密度"),
    ("少許", "少许"),
    ("訊息", "信息"),
    ("資訊", "信息"),
)

_REPLACEMENT_CHAR_RE = re.compile("[\ufffd\u0000-\u0008\u000b\u000c\u000e-\u001f]")
_SPECIAL_TAG_RE = re.compile(r"<\|[^|]+\|>")
_PROMPT_ECHO_RE = re.compile(
    r"(?:"
    r"(?:请|准备|准确|保留|留)?(?:使用|用)?标准(?:简体|硬体|体)?(?:使用标准)?中文[端字章]?(?:(?:并|与)?(?:合理断句?|标点符号?(?:输出)?|标点))?|"
    r"(?:其他)?使用标准(?:简体|硬体|体)?中文章(?:的极限)?|"
    r"请使用标点|"
    r"请使用标准(?:使用)?|"
    r"以下是(?:普通话课堂录音|大学课堂讲解)|"
    r"本节课涉及的术语|课程术语[:：]"
    r")"
)

_CJK = "\u4e00-\u9fff"
_CJK_RE = re.compile(f"[{_CJK}]")

# ---------------------------------------------------------------------------
# Traditional / simplified helpers
# ---------------------------------------------------------------------------


def to_simplified_chinese(text: str) -> str:
    """Convert traditional characters commonly produced by ASR/LLM into simplified Chinese."""
    if not text:
        return ""
    out = text
    for traditional, simplified in _T2S_WORD_FIXES:
        if traditional in out:
            out = out.replace(traditional, simplified)
    out = "".join(_T2S_TABLE.get(ch, ch) for ch in out)
    return out


def traditional_ratio(text: str) -> float:
    """Fraction of characters that are known traditional-only characters."""
    if not text:
        return 0.0
    hits = sum(1 for ch in text if ch in _TRADITIONAL_CHARS)
    return hits / max(1, len(text))


# ---------------------------------------------------------------------------
# Punctuation & disfluency repair
# ---------------------------------------------------------------------------

_RE_SPACE_BETWEEN_CJK = re.compile(f"(?<=[{_CJK}])\\s+(?=[{_CJK}])")
_RE_SPACE_BEFORE_PUNCT = re.compile(r"\s+([，。！？；：、）】》”’])")
_RE_SPACE_AFTER_PUNCT = re.compile(r"([，。！？；：、（【《“‘])\s+")
_RE_DUP_PUNCT = re.compile(r"([，。、；：！？])\1+")
_RE_PUNCT_BEFORE_END = re.compile(r"[，、；：]+\s*(?=[。！？])")
_RE_END_BEFORE_PUNCT = re.compile(r"([。！？])\s*[，、；：]+")
_RE_ASCII_COMMA_CJK = re.compile(f"(?<=[{_CJK}])[,，]|[,，](?=[{_CJK}])")
_RE_ASCII_END_CJK = re.compile(f"(?<=[{_CJK}])([?!;:])(?![0-9A-Za-z])")
_RE_ASCII_END_CJK_2 = re.compile(f"(?<=[{_CJK}])[?!;:](?=[{_CJK}“”\"'])")
_RE_LEADING_PUNCT = re.compile(r"^[，。、；：,.;:\s]+")
_RE_TRAILING_COMMA = re.compile(r"[，、；：,]+$")
_RE_EMPTY_BRACKETS = re.compile(r"[（(]\s*[)）]|【\s*】")
_RE_REPEATED_PHRASE = re.compile(
    r"([\u4e00-\u9fffA-Za-z0-9]{2,18}?)(?:[，,、\-\s]*\1){2,}(?:[\u4e00-\u9fffA-Za-z0-9]{1,6})?"
)
_RE_REPEATED_CJK_CHAR = re.compile(r"([\u4e00-\u9fff])\1{4,}")
_RE_REPEATED_SINGLE_TOKEN = re.compile(
    r"(?<![A-Za-z0-9])([\u4e00-\u9fffA-Za-z0-9])(?:[，,、\-\s]+\1){3,}(?![A-Za-z0-9])"
)
_RE_REPEATED_FILLER = re.compile(
    r"((?:就是|这个|那个|然后|所以|那么|其实|咱们|我们))(?:\s*[，,]?\s*\1){1,}"
)
_RE_SOFT_FILLER = re.compile(r"(?:呃|嗯|额|唔|哎)[，,、]?\s*")
_RE_LAUGHTER = re.compile(r"[（(]\s*(?:笑|笑声|鼓掌|掌声|听不清)\s*[)）]")
# The proofreading model sometimes annotates its own uncertainty inline, e.g.
# “（此处术语识别不确定，保留原字串）”, which must never reach the reader.
_RE_UNCERTAIN_ANNOTATION = re.compile(
    r"[（(][^）)]{0,40}(?:识别|判断|不确定|存疑|保留原字串|听不清)[^）)]{0,12}[）)]"
)

_PUNCT_TO_FULLWIDTH = {",": "，", "?": "？", "!": "！", ";": "；", ":": "："}


def normalize_punctuation(text: str) -> str:
    """Repair doubled / half-width / misplaced Chinese punctuation and stray spaces."""
    if not text:
        return ""
    out = text
    out = _RE_ASCII_COMMA_CJK.sub("，", out)
    out = _RE_ASCII_END_CJK.sub(lambda m: _PUNCT_TO_FULLWIDTH.get(m.group(1), m.group(1)), out)
    out = _RE_ASCII_END_CJK_2.sub(lambda m: _PUNCT_TO_FULLWIDTH.get(m.group(0), m.group(0)), out)
    out = _RE_DUP_PUNCT.sub(r"\1", out)
    out = _RE_END_BEFORE_PUNCT.sub(r"\1", out)
    out = _RE_PUNCT_BEFORE_END.sub("", out)
    out = _RE_EMPTY_BRACKETS.sub("", out)
    out = _RE_SPACE_BEFORE_PUNCT.sub(r"\1", out)
    out = _RE_SPACE_AFTER_PUNCT.sub(r"\1", out)
    out = _RE_SPACE_BETWEEN_CJK.sub("", out)
    out = re.sub(r"\s{2,}", " ", out)
    out = _RE_LEADING_PUNCT.sub("", out.strip())
    out = _RE_TRAILING_COMMA.sub("", out)
    return out.strip()


def strip_model_annotations(text: str) -> str:
    """Remove inline model self-commentary such as “（此处术语识别不确定，保留原字串）”."""
    if not text:
        return ""
    out = _RE_UNCERTAIN_ANNOTATION.sub("", text)
    return normalize_punctuation(out)


def clean_disfluency(text: str) -> str:
    """Remove ASR noise: replacement chars, prompt echoes, filler stutters, stage directions."""
    if not text:
        return ""
    out = _REPLACEMENT_CHAR_RE.sub("", text)
    out = _SPECIAL_TAG_RE.sub("", out)
    if _PROMPT_ECHO_RE.search(out):
        # Whole segment is an echo of the ASR prompt rather than lecture speech.
        stripped = _PROMPT_ECHO_RE.sub("", out).strip(" ，。、")
        out = "" if len(stripped) <= 4 else stripped
    out = _RE_LAUGHTER.sub("", out)
    out = _RE_UNCERTAIN_ANNOTATION.sub("", out)
    out = _RE_REPEATED_CJK_CHAR.sub(r"\1", out)
    out = _RE_REPEATED_PHRASE.sub(r"\1", out)
    out = _RE_REPEATED_SINGLE_TOKEN.sub("", out)
    out = _RE_REPEATED_FILLER.sub(r"\1", out)
    out = _RE_SOFT_FILLER.sub("", out)
    return out.strip(" ，,、-；;：:")


def polish_text(text: str) -> str:
    """Full deterministic polish used both standalone and after the LLM proofread."""
    out = to_simplified_chinese(clean_disfluency(text))
    out = normalize_punctuation(out)
    return out


# ---------------------------------------------------------------------------
# Sentence / paragraph assembly
# ---------------------------------------------------------------------------

_SENT_END = "。！？!?；;…"
_SENT_SPLIT_RE = re.compile(f".+?(?:[{re.escape(_SENT_END)}]+|$)", re.DOTALL)
_HARD_WRAP_LIMIT = 110


def _split_long_sentence(sentence: str, limit: int = _HARD_WRAP_LIMIT) -> list[str]:
    if len(sentence) <= limit:
        return [sentence]
    parts: list[str] = []
    rest = sentence
    while len(rest) > limit:
        window = rest[:limit]
        cut = max(window.rfind("，"), window.rfind("、"), window.rfind("；"))
        if cut < limit // 3:
            cut = limit - 1
        parts.append(rest[: cut + 1].strip())
        rest = rest[cut + 1 :].lstrip("，、 ")
    if rest.strip():
        parts.append(rest.strip())
    return parts


def split_sentences(text: str) -> list[str]:
    """Split Chinese running text into sentences, keeping terminal punctuation."""
    if not text or not text.strip():
        return []
    raw = [m.group(0).strip() for m in _SENT_SPLIT_RE.finditer(text.strip()) if m.group(0).strip()]
    out: list[str] = []
    for item in raw:
        out.extend(_split_long_sentence(item))
    return [s for s in out if s]


def ensure_sentence_end(sentence: str) -> str:
    text = sentence.strip()
    if not text:
        return ""
    text = re.sub(r"[，、；：,;:]+$", "", text).strip()
    if not text:
        return ""
    if text[-1] not in _SENT_END + "：:」』】）)":
        text += "。"
    return text


def join_sentences(sentences: Iterable[str]) -> str:
    """Concatenate sentences without inserting artificial commas."""
    parts = [s.strip() for s in sentences if s and s.strip()]
    return "".join(parts)


def render_transcript_text(segments: Sequence[dict[str, Any]]) -> str:
    """Render segment list as paragraph-separated plain text for transcript_cleaned.txt."""
    paragraphs: list[list[str]] = []
    current_para: int | None = None
    for seg in segments:
        text = str(seg.get("text", "")).strip()
        if not text:
            continue
        para = seg.get("para")
        para_id = int(para) if isinstance(para, (int, float)) and para is not None else None
        if para_id is None:
            para_id = 0 if current_para is None else current_para
        if current_para is None or para_id != current_para:
            paragraphs.append([])
            current_para = para_id
        paragraphs[-1].append(ensure_sentence_end(text))
    blocks = [join_sentences(p) for p in paragraphs if p]
    return "\n\n".join(blocks).strip()


# ---------------------------------------------------------------------------
# Window building & timestamp alignment
# ---------------------------------------------------------------------------

DEFAULT_WINDOW_CHARS = 1100
DEFAULT_WINDOW_MAX_SEGMENTS = 14
MAX_PARAGRAPH_CHARS = 320


def segment_source_text(seg: dict[str, Any]) -> str:
    """Prefer homophone-corrected segment text so downstream proofreading preserves static fixes."""
    return str(seg.get("text") or seg.get("raw_text") or "").strip()


def build_windows(
    segments: Sequence[dict[str, Any]],
    *,
    target_chars: int = DEFAULT_WINDOW_CHARS,
    max_segments: int = DEFAULT_WINDOW_MAX_SEGMENTS,
) -> list[list[dict[str, Any]]]:
    """Group consecutive ASR segments into coherent proofreading windows."""
    windows: list[list[dict[str, Any]]] = []
    current: list[dict[str, Any]] = []
    chars = 0
    for seg in segments:
        text = segment_source_text(seg)
        if not text:
            continue
        current.append(seg)
        chars += len(text)
        if chars >= target_chars or len(current) >= max_segments:
            windows.append(current)
            current = []
            chars = 0
    if current:
        windows.append(current)
    return windows


def window_source_text(window: Sequence[dict[str, Any]]) -> str:
    return join_sentences(segment_source_text(s) for s in window)


def _seg_bounds(seg: dict[str, Any]) -> tuple[float, float]:
    start = float(seg.get("start", seg.get("start_sec", 0.0)) or 0.0)
    end = float(seg.get("end", seg.get("end_sec", start + 3.0)) or (start + 3.0))
    end = max(end, start)
    return start, end


def _interpolate_time(points: Sequence[tuple[float, float]], chars: float) -> float:
    """Piecewise-linear map from cumulative character offset to wall-clock seconds."""
    if not points:
        return 0.0
    if chars <= points[0][0]:
        return points[0][1]
    for (c0, t0), (c1, t1) in itertools.pairwise(points):
        if c0 <= chars <= c1:
            span = max(1e-6, c1 - c0)
            return t0 + (chars - c0) / span * (t1 - t0)
    return points[-1][1]


def align_proofread_output(
    window: Sequence[dict[str, Any]],
    model_output: str,
    *,
    para_start: int = 0,
) -> list[dict[str, Any]]:
    """Split model output into sentences/paragraphs and map them back onto the audio timeline."""
    if not window:
        return []
    cleaned = polish_text(model_output)
    if not cleaned:
        return []

    raw_paragraphs = [p.strip() for p in re.split(r"\n\s*\n", cleaned) if p.strip()]
    if len(raw_paragraphs) <= 1:
        raw_paragraphs = [line.strip() for line in cleaned.splitlines() if line.strip()]
    if not raw_paragraphs:
        return []

    sentence_entries: list[tuple[int, str]] = []
    for p_idx, paragraph in enumerate(raw_paragraphs):
        for sentence in split_sentences(paragraph):
            sentence_entries.append((para_start + p_idx, ensure_sentence_end(sentence)))
    if not sentence_entries:
        return []

    # Models often return one giant paragraph; enforce a readable rhythm (~300 chars/paragraph)
    # while still respecting the paragraph breaks the model did produce.
    grouped: list[tuple[int, str]] = []
    current_para = para_start
    para_chars = 0
    last_src_para: int | None = None
    for src_para, sentence in sentence_entries:
        starts_new = (
            last_src_para is None
            or src_para != last_src_para
            or para_chars >= MAX_PARAGRAPH_CHARS
        )
        if starts_new and last_src_para is not None:
            current_para += 1
            para_chars = 0
        grouped.append((current_para, sentence))
        para_chars += len(sentence)
        last_src_para = src_para
    sentence_entries = grouped

    # Timeline anchors from the original segments (cumulative characters -> seconds).
    total_src = 0
    points: list[tuple[float, float]] = [(0.0, _seg_bounds(window[0])[0])]
    for seg in window:
        text_len = len(segment_source_text(seg)) or 1
        total_src += text_len
        end_sec = _seg_bounds(seg)[1]
        points.append((float(total_src), end_sec))
    window_start = _seg_bounds(window[0])[0]
    window_end = max(_seg_bounds(window[-1])[1], window_start + 1.0)

    total_out = sum(len(text) for _, text in sentence_entries) or 1
    aligned: list[dict[str, Any]] = []
    produced = 0
    for para_id, sentence in sentence_entries:
        start_chars = produced / total_out * total_src
        end_chars = (produced + len(sentence)) / total_out * total_src
        produced += len(sentence)
        start_sec = max(window_start, min(window_end, _interpolate_time(points, start_chars)))
        end_sec = max(start_sec + 0.6, min(window_end + 1.0, _interpolate_time(points, end_chars)))
        aligned.append(
            {
                "start": round(start_sec, 2),
                "end": round(end_sec, 2),
                "text": sentence,
                "para": para_id,
            }
        )
    return aligned


def monotonic_fix(segments: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Guarantee non-overlapping, strictly increasing timestamps across the transcript."""
    prev_end = -1.0
    for seg in segments:
        start = float(seg.get("start", 0.0))
        end = float(seg.get("end", start + 1.0))
        start = max(start, prev_end)
        if end <= start:
            end = start + 0.5
        seg["start"] = round(start, 2)
        seg["end"] = round(end, 2)
        prev_end = end
    return segments


def sanitize_segment_times(
    segments: Sequence[dict[str, Any]],
    *,
    chars_per_sec: float = 4.0,
) -> list[dict[str, Any]]:
    """Shrink pathological ASR spans (a 70-char utterance claiming 7 minutes breaks seeking)."""
    out: list[dict[str, Any]] = []
    for seg in segments:
        item = dict(seg)
        start, end = _seg_bounds(item)
        chars = max(1, len(segment_source_text(item)))
        expected = max(0.8, chars / max(0.5, chars_per_sec))
        duration = end - start
        if duration > 25.0 and duration > expected * 6.0:
            item["end"] = round(start + expected, 2)
        out.append(item)
    return out


# ---------------------------------------------------------------------------
# AI output quality gate
# ---------------------------------------------------------------------------

_META_OUTPUT_RE = re.compile(
    r"```|抱歉|对不起|无法(?:完成|处理|提供)|作为(?:一个)?\s*AI|以下是(?:整理|校对)|"
    r"整理后[:：]|校对后[:：]|注意[:：]以下"
)
# The model occasionally talks to itself ("…？不，应该是…") and leaks its uncertainty into the text.
_SELF_TALK_RE = re.compile(r"[？?]\s*不[，,、]|[？?]\s*不对[，,]|（\s*不确定\s*）|\(\s*不确定\s*\)")
_BAD_SENTENCE_PREFIX = ("好的", "当然", "没问题")

_LEADING_LABEL_RE = re.compile(
    r"^(?:整理后(?:的)?(?:文本|正文|内容)?|校对后(?:的)?(?:文本|正文|内容)?|结果|输出|正文)[:：]\s*"
)
_QUOTE_WRAP_RE = re.compile(r'^["“「『](.+)[”"」』]$', re.DOTALL)


def sanitize_model_output(raw: str) -> str:
    """Strip code fences, chat prefixes and wrapping quotes that leak into plain-text output."""
    text = (raw or "").strip()
    fence = re.match(r"^```[a-zA-Z]*\s*\n?(.*?)\n?```$", text, re.DOTALL)
    if fence:
        text = fence.group(1).strip()
    text = _LEADING_LABEL_RE.sub("", text)
    text = _RE_UNCERTAIN_ANNOTATION.sub("", text)
    quoted = _QUOTE_WRAP_RE.match(text)
    if quoted:
        text = quoted.group(1).strip()
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    lines = [ln.strip() for ln in text.splitlines()]
    return "\n".join(lines).strip()


def _cjk_count(text: str) -> int:
    return len(_CJK_RE.findall(text))


_TERM_SUFFIXES = ("ing", "ed", "es", "s", "er", "or", "ion")


def _normalize_term(token: str) -> str:
    return re.sub(r"[^a-z0-9]", "", token.lower())


def _stem_term(token: str) -> str:
    """Crude English stemmer so 'encoded'/'encoder' or 'GPT-4'/'gpt4' compare equal."""
    for suffix in _TERM_SUFFIXES:
        if token.endswith(suffix) and len(token) - len(suffix) >= 3:
            return token[: -len(suffix)]
    return token


def _term_stats(source: str, output: str) -> tuple[float, int]:
    """(coverage, term-count) for meaningful latin/number tokens in the source."""
    terms = {_stem_term(_normalize_term(t)) for t in re.findall(r"[A-Za-z]{2,}|\d{2,}(?:\.\d+)?", source)}
    terms = {t for t in terms if t}
    if not terms:
        return 1.0, 0
    norm_out = _normalize_term(output)
    hit = sum(1 for t in terms if t in norm_out)
    return hit / len(terms), len(terms)


def _term_coverage(source: str, output: str) -> float:
    """Share of meaningful digits / latin terms from the source that survived in the output.

    Single digits are ignored on purpose: proofreaders legitimately rewrite "第 1 章" as "第一章"
    and "十的 0 次方" as "十的零次方", which must not count as dropped content.
    """
    return _term_stats(source, output)[0]


def is_plausible_proofread(source: str, output: str) -> tuple[bool, str]:
    """Reject truncated, hallucinated, meta-commenting or content-dropping model output."""
    out = (output or "").strip()
    if not out:
        return False, "empty_output"
    if _META_OUTPUT_RE.search(out):
        return False, "meta_or_fence"
    if _SELF_TALK_RE.search(out):
        return False, "self_talk"
    if out.startswith(_BAD_SENTENCE_PREFIX) and len(out) < 40:
        return False, "chat_prefix"
    src_cjk = _cjk_count(source)
    out_cjk = _cjk_count(out)
    if src_cjk >= 40:
        ratio = out_cjk / max(1, src_cjk)
        if ratio < 0.62:
            return False, f"content_lost(ratio={ratio:.2f})"
        if ratio > 1.45:
            return False, f"content_expanded(ratio={ratio:.2f})"
    # Gross term omission (summarising instead of transcribing).  Heavy correction of garbled
    # ASR pseudo-English legitimately lowers coverage, so only near-total loss of a term-rich
    # window is rejected.
    coverage, term_count = _term_stats(source, out)
    if term_count >= 6 and coverage < 0.2:
        return False, "terms_dropped"
    if traditional_ratio(out) > 0.002:
        return False, "traditional_chars"
    # Repetition loops (whisper/LLM) look like the same sentence many times over.
    sentences = split_sentences(out)
    if len(sentences) >= 4:
        unique = len({s.strip("。！？") for s in sentences})
        if unique / len(sentences) < 0.55:
            return False, "repetition_loop"
    return True, "ok"


# ---------------------------------------------------------------------------
# Deterministic segmentation (no LLM configured / fallback path)
# ---------------------------------------------------------------------------


def polish_segments(
    segments: Sequence[dict[str, Any]],
    *,
    max_sentence_chars: int = 260,
) -> list[dict[str, Any]]:
    """Apply deterministic cleanup while keeping the original per-utterance timing.

    Long utterances are re-split into sentences and their time ranges distributed by
    character share so the interactive transcript stays clickable at sentence granularity.
    """
    out: list[dict[str, Any]] = []
    prev_end = -1.0
    para = 0
    para_chars = 0
    for seg in sanitize_segment_times(segments):
        raw = segment_source_text(seg)
        if not raw:
            continue
        text = polish_text(raw)
        if not text:
            continue
        start, end = _seg_bounds(seg)
        start = max(start, prev_end)
        end = max(end, start + 0.5)
        sentences = split_sentences(text) or [text]
        if len(sentences) == 1:
            out.append({"start": round(start, 2), "end": round(end, 2), "text": ensure_sentence_end(sentences[0]), "raw_text": raw, "para": para})
            para_chars += len(sentences[0])
        else:
            total = sum(len(s) for s in sentences) or 1
            cursor = 0
            for sentence in sentences:
                s_start = start + (end - start) * (cursor / total)
                cursor += len(sentence)
                s_end = start + (end - start) * (cursor / total)
                out.append(
                    {
                        "start": round(s_start, 2),
                        "end": round(max(s_start + 0.4, s_end), 2),
                        "text": ensure_sentence_end(sentence),
                        "raw_text": raw,
                        "para": para,
                    }
                )
                para_chars += len(sentence)
        if para_chars >= max_sentence_chars:
            para += 1
            para_chars = 0
        prev_end = out[-1]["end"] if out else end
    return monotonic_fix(out)


def assign_paragraphs_by_time(segments: list[dict[str, Any]], *, target_chars: int = 260) -> list[dict[str, Any]]:
    """Give deterministic segment lists a readable paragraph rhythm when no LLM ran."""
    para = 0
    chars = 0
    for seg in segments:
        seg["para"] = para
        chars += len(str(seg.get("text", "")))
        if chars >= target_chars:
            para += 1
            chars = 0
    return segments


def estimate_window_tokens(text: str) -> int:
    """Rough completion budget for one proofreading window (Chinese ≈ 1 token/char)."""
    return math.ceil(len(text) * 1.6) + 200
