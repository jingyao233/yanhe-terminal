import katex from "katex";
import "katex/dist/katex.min.css";
import { SLIDE_ANCHOR_SRC, normalizeNoteAnchors, parseSlideAnchor } from "./noteAnchors";

/**
 * 清洗大模型生成的 Mermaid 流程图语法，防止节点/连线中的括号、冒号、引号导致渲染崩溃。
 */
export function sanitizeMermaidCode(raw: string): string {
  const normalized = (raw || "")
    .replace(/\r\n/g, "\n")
    .replace(/[—－]>/g, "-->")
    .trim();
  if (!normalized) return normalized;

  const isFlowchart = /^(?:flowchart|graph)\b/im.test(normalized);
  if (!isFlowchart) return normalized;

  const wrapLongLabel = (rawText: string): string => {
    const clean = rawText.trim();
    const unquoted =
      (clean.startsWith('"') && clean.endsWith('"')) || (clean.startsWith("'") && clean.endsWith("'"))
        ? clean.slice(1, -1)
        : clean;
    if (/<br\s*\/?>/i.test(unquoted) || unquoted.length <= 14) {
      return clean;
    }
    const lines: string[] = [];
    let rest = unquoted;
    while (rest.length > 14) {
      let cut = -1;
      for (const sep of ["/", "、", "，", ",", "+", "→", " "]) {
        const pos = rest.lastIndexOf(sep, 14);
        if (pos >= 5) {
          cut = pos + 1;
          break;
        }
      }
      if (cut === -1) cut = 13;
      lines.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) lines.push(rest);
    return `"${lines.join("<br/>").replace(/"/g, "#quot;")}"`;
  };

  const quoteInner = (text: string): string => {
    const wrapped = wrapLongLabel(text);
    const trimmed = wrapped.trim();
    if (
      (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'"))
    ) {
      return trimmed;
    }
    if (!/[()\[\]{}:;"'<>|]/.test(trimmed)) {
      return trimmed;
    }
    const safe = trimmed.replace(/"/g, "#quot;");
    return `"${safe}"`;
  };

  return normalized
    .split("\n")
    .map((line) => {
      const stripped = line.trim();
      if (
        !stripped ||
        stripped.startsWith("%%") ||
        /^(?:flowchart|graph|subgraph|end|classDef|class|style|linkStyle|click)\b/i.test(stripped)
      ) {
        return line;
      }
      // 1. 先处理连线标签 -->|label|（兼容箭头与竖线之间的空格）
      let out = line.replace(/(\-\->|\-\.\->|==>|\-\-\-)\s*\|([^|\n]+)\|/g, (_m, arrow: string, lbl: string) => {
        return `${arrow}|${quoteInner(lbl)}|`;
      });
      // 2. 处理常见节点形状：id[label] / id(label) / id{label}（单次扫描，避免二次匹配已包引号内部的括号）
      out = out.replace(
        /(\b[A-Za-z0-9_]+)(\[[^\]\n]+\]|\([^)\n]+\)|\{[^}\n]+\})/g,
        (full, id: string, bracketed: string) => {
          const openCh = bracketed[0];
          const closeCh = bracketed[bracketed.length - 1];
          const lbl = bracketed.slice(1, -1);
          if (lbl.startsWith(openCh)) return full;
          return `${id}${openCh}${quoteInner(lbl)}${closeCh}`;
        }
      );
      return out;
    })
    .join("\n");
}


export function escapeHtml(raw: string): string {
  return raw.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function renderKatexSafe(tex: string, displayMode = false): string {
  try {
    return katex.renderToString(tex.trim(), { displayMode, throwOnError: false });
  } catch {
    return escapeHtml(displayMode ? `$$${tex}$$` : `$${tex}$`);
  }
}

export function renderInlineMathAndText(text: string): string {
  // 去掉锚点外的反引号、合并同一行里重复贴的时间戳/页戳（长课 3 位分钟、多页范围都要认）。
  const normalized = normalizeNoteAnchors(text);

  // Protect code spans & math expressions BEFORE HTML escaping so <, >, &, * inside LaTeX remain intact.
  const protectedTokens: string[] = [];
  const stash = (html: string): string => {
    const idx = protectedTokens.length;
    protectedTokens.push(html);
    return `\u0000YHT_${idx}\u0000`;
  };

  let masked = normalized.replace(/\\\*/g, "\u0000STAR\u0000");
  // Convert exam/outline tags like `[大纲重点]` or [概念辨析] into dedicated pill badges distinct from prose
  masked = masked.replace(
    /`?\[(大纲重点(?:[·•・][^\]\n]+)?|概念辨析|计算必考|原理推导|案例分析|高频必考|易错预警|必知信息|考情提示)\]`?/g,
    (_m, label: string) => {
      const isOutline = label.startsWith("大纲重点");
      const cls = isOutline
        ? "ml-1.5 inline-flex items-center border border-[var(--rl-warn-line)] bg-[var(--rl-warn-soft)] px-1.5 py-0.5 align-middle font-mono-tech text-[10px] font-bold tracking-wide text-[var(--rl-warn)] dark:text-amber-400"
        : "ml-1.5 inline-flex items-center border border-[var(--rl-accent)]/40 bg-[var(--rl-accent-soft)] px-1.5 py-0.5 align-middle font-mono-tech text-[10px] font-semibold tracking-wide text-[var(--rl-accent)]";
      return stash(`<span class="${cls}">${escapeHtml(label)}</span>`);
    }
  );
  masked = masked.replace(
    /`([^`]+)`/g,
    (_m, code) => stash(`<code class="border border-[var(--rl-line)] bg-[var(--rl-surface-soft)] px-1 py-0.5 font-mono-tech text-[12.5px]">${escapeHtml(code.replace(/\u0000STAR\u0000/g, "*"))}</code>`)
  );
  masked = masked.replace(/\$\$([^$\n]+?)\$\$/g, (_m, tex) => stash(renderKatexSafe(tex.replace(/\u0000STAR\u0000/g, "*"), false)));
  masked = masked.replace(/\\\(([\s\S]+?)\\\)/g, (_m, tex) => stash(renderKatexSafe(tex.replace(/\u0000STAR\u0000/g, "*"), false)));
  masked = masked.replace(/\$([^$\n]+?)\$/g, (_m, tex) => stash(renderKatexSafe(tex.replace(/\u0000STAR\u0000/g, "*"), false)));

  const html = escapeHtml(masked)
    .replace(/==((?:(?!==).)+)==/g, '<mark class="rl-key-point" title="核心考点（挖空模式下可点击揭晓）">$1</mark>')
    .replace(/\*\*((?:(?!\*\*).)+)\*\*/g, "<strong>$1</strong>")
    .replace(/\u0000STAR\u0000/g, "*")
    .replace(
      new RegExp("\\[(\\d{1,3}):(\\d{2})\\]", "g"),
      (_m, mm, ss) =>
        `<button type="button" data-seek-sec="${Number(mm) * 60 + Number(ss)}" class="ml-1 inline-flex items-center gap-0.5 px-1 py-0 align-baseline font-mono-tech text-[11px] tabular-nums text-[var(--rl-muted)] opacity-65 transition-colors hover:bg-[var(--rl-accent-soft)] hover:text-[var(--rl-accent)] hover:opacity-100">@${mm}:${ss}</button>`
    )
    .replace(
      new RegExp(SLIDE_ANCHOR_SRC, "gi"),
      (whole) => {
        const { head, tail, isRange } = parseSlideAnchor(whole);
        if (!head) return whole;
        if (!isRange || tail === head) {
          return `<button type="button" data-seek-slide="${head}" class="ml-0.5 inline-flex items-center gap-0.5 px-1 py-0 align-baseline font-mono-tech text-[11px] tabular-nums text-[var(--rl-muted)] opacity-65 transition-colors hover:bg-[var(--rl-accent-soft)] hover:text-[var(--rl-accent)] hover:opacity-100">#P${head}</button>`;
        }
        return (
          `<span class="ml-0.5 inline-flex items-center font-mono-tech text-[11px] tabular-nums">` +
          `<button type="button" data-seek-slide="${head}" class="px-1 py-0 text-[var(--rl-muted)] opacity-70 transition-colors hover:bg-[var(--rl-accent-soft)] hover:text-[var(--rl-accent)] hover:opacity-100">#P${head}</button>` +
          `<span class="text-[var(--rl-muted)] opacity-45">–</span>` +
          `<button type="button" data-seek-slide="${tail}" class="px-1 py-0 text-[var(--rl-muted)] opacity-70 transition-colors hover:bg-[var(--rl-accent-soft)] hover:text-[var(--rl-accent)] hover:opacity-100">#P${tail}</button>` +
          `</span>`
        );
      }
    );

  return html.replace(/\u0000YHT_(\d+)\u0000/g, (_m, idx) => protectedTokens[Number(idx)] ?? "");
}

export function repairUnclosedVisualFences(md: string): string {
  const lines = (md || "").split(/\r?\n/);
  const out: string[] = [];
  let inVisualFence = false;
  for (const ln of lines) {
    const t = ln.trim();
    if (!inVisualFence && /^```(?:mermaid|h5|echarts|interactive|3d|threejs)\b/i.test(t)) {
      inVisualFence = true;
      out.push(ln);
      continue;
    }
    if (inVisualFence) {
      if (t === "```") {
        inVisualFence = false;
        out.push(ln);
        continue;
      }
      if (/^#{1,3}\s+/.test(t)) {
        out.push("```");
        inVisualFence = false;
      }
    }
    out.push(ln);
  }
  if (inVisualFence) {
    out.push("```");
  }
  return out.join("\n");
}

/**
 * 按行状态机切分 Markdown 块级代码/可视化/跨行公式，避免表格内的 $$/\[ 或未闭合公式把整张表格劈成原码。
 */
export function splitMarkdownBlocks(md: string): string[] {
  const lines = (md || "").replace(/\r\n/g, "\n").split("\n");
  const blocks: string[] = [];
  let textBuf: string[] = [];
  let fenceBuf: string[] = [];
  let inFence = false;
  let mathBuf: string[] = [];
  let mathEnd: "$$" | "\\]" | null = null;

  const flushText = () => {
    if (textBuf.length > 0) {
      blocks.push(textBuf.join("\n"));
      textBuf = [];
    }
  };

  for (const ln of lines) {
    const t = ln.trim();
    if (inFence) {
      fenceBuf.push(ln);
      if (t === "```") {
        blocks.push(fenceBuf.join("\n"));
        fenceBuf = [];
        inFence = false;
      }
      continue;
    }
    if (mathEnd) {
      mathBuf.push(ln);
      if (t.endsWith(mathEnd)) {
        blocks.push(mathBuf.join("\n"));
        mathBuf = [];
        mathEnd = null;
      }
      continue;
    }
    if (/^```(?:mermaid|3d|threejs|echarts|interactive|h5|[\w-]*)\s*$/i.test(t)) {
      flushText();
      inFence = true;
      fenceBuf = [ln];
      continue;
    }
    if (!t.startsWith("|")) {
      if ((t.startsWith("$$") && t.endsWith("$$") && t.length > 4) || (t.startsWith("\\[") && t.endsWith("\\]") && t.length > 4)) {
        flushText();
        blocks.push(t);
        continue;
      }
      if (t === "$$" || t.startsWith("$$")) {
        flushText();
        mathEnd = "$$";
        mathBuf = [ln];
        continue;
      }
      if (t === "\\[" || t.startsWith("\\[")) {
        flushText();
        mathEnd = "\\]";
        mathBuf = [ln];
        continue;
      }
    }
    textBuf.push(ln);
  }
  if (fenceBuf.length > 0) blocks.push(fenceBuf.join("\n"));
  if (mathBuf.length > 0) blocks.push(mathBuf.join("\n"));
  flushText();
  return blocks;
}

/**
 * 安全切分 Markdown 表格行：保护转义 \|、行内代码 `a|b` 及数学公式 $P(A|B)$ / $|x|$ 中的竖线。
 */
export function parseMarkdownTableRow(row: string): string[] {
  let s = (row || "").trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);

  const cells: string[] = [];
  let cur = "";
  let inCode = false;
  let inMath = false;

  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (ch === "\\" && i + 1 < s.length) {
      if (s[i + 1] === "|" && !inCode && !inMath) {
        cur += "|";
      } else {
        cur += ch + s[i + 1];
      }
      i += 1;
      continue;
    }
    if (ch === "`") {
      inCode = !inCode;
      cur += ch;
      continue;
    }
    if (ch === "$" && !inCode) {
      inMath = !inMath;
      cur += ch;
      continue;
    }
    if (ch === "|" && !inCode && !inMath) {
      cells.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}
