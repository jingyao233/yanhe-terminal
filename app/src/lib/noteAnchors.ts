/**
 * 笔记里的“时间戳 / PPT 页”锚点解析。
 *
 * 这里踩过两个坑，都跟长课有关：
 *  1. 原来只认 1~2 位分钟数，于是 `[139:32]` 这种 100 分钟以上的时间戳整条不匹配，
 *     连按钮都不会生成——一节 149 分钟的课，最后 47 分钟全是“死锚点”。
 *  2. 原来只认单页 `[PPT_96]`，模型偶尔写 `[PPT_96–99]`（一节能覆盖多页）就不匹配。
 * 现在统一放宽：分钟支持 3 位，页支持范围（跳第一页，按钮显示范围）。
 */

/** 时间锚点：`[139:32]`、`[06:22]`。 */
export const TIME_ANCHOR_SRC = String.raw`\[\d{1,3}:\d{2}\]`;

/** 页锚点：`[PPT_96]`、`[PPT 96]`、`[PPT_96–99]`、`[PPT_96、97]`。 */
export const SLIDE_ANCHOR_SRC = String.raw`\[PPT[_\s]?\d+(?:\s*[-–—~至,，、]\s*\d+)*\]`;

const SEPARATORS = /[-–—~至,，、]/;

/**
 * 去掉锚点外面的反引号，并把同一行里重复贴的时间戳/页戳合并成一个。
 * 例：`` `[139:32]` `` → `[139:32]`；`[139:32] [139:32]` → `[139:32]`。
 */
export function normalizeNoteAnchors(text: string): string {
  const time = TIME_ANCHOR_SRC;
  const slide = SLIDE_ANCHOR_SRC;
  return text
    .replace(new RegExp("`(" + time + ")`", "g"), "$1")
    .replace(new RegExp("`(" + slide + ")`", "gi"), "$1")
    // 仅合并完全相同的连续重复锚点，保留相邻的不同页戳或不同时间戳（如 [PPT_12] [PPT_13]）
    .replace(new RegExp("(" + time + ")(?:\\s*\\1)+", "g"), "$1")
    .replace(new RegExp("(" + slide + ")(?:\\s*\\1)+", "gi"), "$1");
}

/** 把一个页锚点的内容拆成「首/尾页码」（`[PPT_96–99]` → 96, 99）。 */
export function parseSlideAnchor(inner: string): { head: number; tail: number; isRange: boolean } {
  const nums = (inner.match(/\d+/g) ?? []).map(Number).filter((n) => Number.isFinite(n));
  if (nums.length === 0) {
    return { head: 0, tail: 0, isRange: false };
  }
  const head = nums[0];
  const tail = nums[nums.length - 1];
  return { head, tail, isRange: nums.length > 1 };
}

export interface NoteAnchorStats {
  timeAnchors: number;
  slideAnchors: number;
  /** 修正前会被漏掉、点不动的锚点（分钟 ≥100 的时间戳 + 多页范围）。 */
  previouslyDead: number;
}

/**
 * 体检用：统计一段 Markdown 里能被新规则认出来的锚点，以及按旧规则会漏掉多少个。
 * 旧规则 = 分钟最多 2 位 + 只认单页。
 */
export function auditNoteAnchors(markdown: string): NoteAnchorStats {
  const timeMatches = markdown.match(new RegExp(TIME_ANCHOR_SRC, "g")) ?? [];
  const slideMatches = markdown.match(new RegExp(SLIDE_ANCHOR_SRC, "gi")) ?? [];
  const longTime = timeMatches.filter((m) => {
    const mm = Number(m.slice(1, -1).split(":")[0]);
    return mm >= 100;
  }).length;
  const rangeSlides = slideMatches.filter((m) => SEPARATORS.test(m)).length;
  return {
    timeAnchors: timeMatches.length,
    slideAnchors: slideMatches.length,
    previouslyDead: longTime + rangeSlides,
  };
}
