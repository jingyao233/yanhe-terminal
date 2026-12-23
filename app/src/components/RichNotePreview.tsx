import React, { useEffect, useRef } from "react";
import {
  parseMarkdownTableRow,
  renderInlineMathAndText,
  renderKatexSafe,
  repairUnclosedVisualFences,
  sanitizeMermaidCode,
  splitMarkdownBlocks,
} from "../lib/noteBlockParser";
import { MermaidBlock } from "./noteBlocks/MermaidBlock";
import {
  EChartsBlock,
  H5VisualBlock,
  InteractiveAnimBlock,
  ThreeSceneBlock,
} from "./noteBlocks/ChartBlocks";

export { parseMarkdownTableRow, sanitizeMermaidCode, splitMarkdownBlocks };

export const RichNotePreview: React.FC<{
  markdown: string;
  clozeMode?: boolean;
  clozeResetSeq?: number;
  wide?: boolean;
  onClozeRevealChange?: (revealed: number, total: number) => void;
  onClozeMissedChange?: (missedTerms: string[]) => void;
  onSeekTimestamp?: (sec: number) => void;
  onSeekSlide?: (slideNum: number) => void;
  onEditBlock?: (rawBlock: string) => void;
  onDeleteBlock?: (rawBlock: string) => void;
}> = ({
  markdown,
  clozeMode = false,
  clozeResetSeq = 0,
  wide = false,
  onClozeRevealChange,
  onClozeMissedChange,
  onSeekTimestamp,
  onSeekSlide,
  onEditBlock,
  onDeleteBlock,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const safeMarkdown = repairUnclosedVisualFences(markdown);
  const segments = splitMarkdownBlocks(safeMarkdown);

  const wrapEditableBlock = (key: React.Key, rawBlock: string, child: React.ReactNode) => {
    if (!onEditBlock && !onDeleteBlock) return <React.Fragment key={key}>{child}</React.Fragment>;
    return (
      <div key={key} className="group relative">
        <div className="pointer-events-none absolute right-2 top-2 z-10 flex items-center gap-1 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100">
          {onEditBlock && (
            <button
              type="button"
              onClick={() => onEditBlock(rawBlock)}
              className="border border-[var(--rl-line-strong)] bg-[var(--rl-surface)]/95 px-2 py-0.5 font-mono-tech text-[11px] font-semibold text-[var(--rl-accent)] shadow-sm hover:bg-[var(--rl-accent)] hover:text-[var(--rl-signal-ink)]"
            >
              编辑
            </button>
          )}
          {onDeleteBlock && (
            <button
              type="button"
              onClick={() => onDeleteBlock(rawBlock)}
              className="border border-[var(--rl-danger-line)] bg-[var(--rl-surface)]/95 px-2 py-0.5 font-mono-tech text-[11px] font-semibold text-[var(--rl-danger)] shadow-sm hover:bg-[var(--rl-danger)] hover:text-[var(--rl-danger-ink)]"
            >
              删除
            </button>
          )}
        </div>
        {child}
      </div>
    );
  };

  const emitClozeStats = () => {
    if (!containerRef.current) return;
    if (onClozeRevealChange) {
      const all = containerRef.current.querySelectorAll("mark.rl-key-point");
      const rev = containerRef.current.querySelectorAll("mark.rl-key-point.rl-cloze-revealed");
      onClozeRevealChange(rev.length, all.length);
    }
    if (onClozeMissedChange) {
      const missedNodes = containerRef.current.querySelectorAll("mark.rl-key-point.rl-cloze-missed");
      const terms = Array.from(missedNodes)
        .map((n) => (n.textContent || "").trim())
        .filter(Boolean);
      onClozeMissedChange(Array.from(new Set(terms)));
    }
  };

  const handleContainerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (clozeMode) {
      const kpEl = target.closest<HTMLElement>("mark.rl-key-point");
      if (kpEl) {
        kpEl.classList.toggle("rl-cloze-revealed");
        emitClozeStats();
        return;
      }
    }
    const secBtn = target.closest<HTMLElement>("[data-seek-sec]");
    if (secBtn && onSeekTimestamp) {
      const sec = Number(secBtn.getAttribute("data-seek-sec"));
      if (Number.isFinite(sec)) onSeekTimestamp(sec);
      return;
    }
    const slideBtn = target.closest<HTMLElement>("[data-seek-slide]");
    if (slideBtn && onSeekSlide) {
      const slideNum = Number(slideBtn.getAttribute("data-seek-slide"));
      if (Number.isFinite(slideNum)) onSeekSlide(slideNum);
    }
  };

  const handleContainerContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!clozeMode) return;
    const target = e.target as HTMLElement;
    const kpEl = target.closest<HTMLElement>("mark.rl-key-point");
    if (!kpEl) return;
    e.preventDefault();
    kpEl.classList.add("rl-cloze-revealed");
    kpEl.classList.toggle("rl-cloze-missed");
    emitClozeStats();
  };

  useEffect(() => {
    if (containerRef.current && (!clozeMode || clozeResetSeq > 0)) {
      const nodes = containerRef.current.querySelectorAll("mark.rl-key-point");
      nodes.forEach((n) => {
        n.classList.remove("rl-cloze-revealed");
        if (!clozeMode || clozeResetSeq > 0) n.classList.remove("rl-cloze-missed");
      });
    }
    emitClozeStats();
  }, [markdown, clozeMode, clozeResetSeq]);

  return (
    <div
      ref={containerRef}
      onClick={handleContainerClick}
      onContextMenu={handleContainerContextMenu}
      className={`${wide ? "w-full" : "mx-auto max-w-[74ch]"} space-y-2.5 text-[14px] leading-[1.78] text-[var(--rl-ink)] ${
        clozeMode ? "rl-cloze-active" : ""
      }`}
    >
      {segments.map((seg, idx) => {
        if (!seg.trim()) return null;
        if (seg.startsWith("```h5")) {
          return wrapEditableBlock(idx, seg, <H5VisualBlock code={seg.replace(/^```h5\r?\n?/, "").replace(/```$/, "")} />);
        }
        if (seg.startsWith("```mermaid")) {
          return wrapEditableBlock(idx, seg, <MermaidBlock code={seg.replace(/^```mermaid\r?\n?/, "").replace(/```$/, "")} />);
        }
        if (seg.startsWith("```echarts")) {
          return wrapEditableBlock(idx, seg, <EChartsBlock optionRaw={seg.replace(/^```echarts\r?\n?/, "").replace(/```$/, "")} />);
        }
        if (seg.startsWith("```interactive")) {
          return wrapEditableBlock(idx, seg, <InteractiveAnimBlock specRaw={seg.replace(/^```interactive\r?\n?/, "").replace(/```$/, "")} />);
        }
        if (seg.startsWith("```3d") || seg.startsWith("```threejs")) {
          return wrapEditableBlock(idx, seg, <ThreeSceneBlock specRaw={seg.replace(/^```(?:3d|threejs)\r?\n?/, "").replace(/```$/, "")} />);
        }
        if ((seg.startsWith("$$") && seg.endsWith("$$")) || (seg.startsWith("\\[") && seg.endsWith("\\]"))) {
          const tex = seg.slice(2, -2).trim();
          const html = renderKatexSafe(tex, true);
          return wrapEditableBlock(
            idx,
            seg,
            <div className="my-2 overflow-x-auto py-1" dangerouslySetInnerHTML={{ __html: html }} />
          );
        }
        if (seg.startsWith("```")) {
          const code = seg.replace(/^```[\w-]*\n?/, "").replace(/```$/, "");
          return wrapEditableBlock(
            idx,
            seg,
            <pre className="my-2 overflow-x-auto border border-[var(--rl-line)] bg-[var(--rl-field)] p-3 font-mono-tech text-xs leading-relaxed">
              {code}
            </pre>
          );
        }
        return (
          <div key={idx} className="space-y-1.5">
            {(() => {
              const rawLines = seg.split(/\r?\n/);
              const nodes: React.ReactNode[] = [];
              let i = 0;

              while (i < rawLines.length) {
                const rawLine = rawLines[i];
                const t = rawLine.trim();
                if (!t) {
                  i += 1;
                  continue;
                }

                // Markdown table block: | col1 | col2 |
                if (t.startsWith("|") && t.includes("|", 1)) {
                  const tableLines: string[] = [];
                  while (i < rawLines.length && rawLines[i].trim().startsWith("|")) {
                    tableLines.push(rawLines[i].trim());
                    i += 1;
                  }
                  const parseCells = parseMarkdownTableRow;
                  if (tableLines.length >= 2) {
                    const headers = parseCells(tableLines[0]);
                    const isSep = /^[\s|:-]+$/.test(tableLines[1]);
                    const bodyRows = tableLines.slice(isSep ? 2 : 1).map(parseCells);
                    nodes.push(
                      <div key={`tbl_${i}`} className="my-2.5 overflow-x-auto border border-[var(--rl-line)]">
                        <table className="w-full border-collapse text-left text-[13px]">
                          <thead className="bg-[var(--rl-surface-soft)] text-[var(--rl-ink)]">
                            <tr>
                              {headers.map((h, hi) => (
                                <th
                                  key={hi}
                                  className="border-b border-r border-[var(--rl-line)] px-2.5 py-1.5 font-semibold last:border-r-0"
                                  dangerouslySetInnerHTML={{ __html: renderInlineMathAndText(h) }}
                                />
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {bodyRows.map((cells, ri) => (
                              <tr key={ri} className="odd:bg-[var(--rl-field)] even:bg-[var(--rl-surface)]/40">
                                {headers.map((_, ci) => (
                                  <td
                                    key={ci}
                                    className="border-b border-r border-[var(--rl-line)] px-2.5 py-1.5 align-top last:border-r-0"
                                    dangerouslySetInnerHTML={{ __html: renderInlineMathAndText(cells[ci] ?? "") }}
                                  />
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    );
                    continue;
                  }
                }

                const headingMatch = t.match(/^(#{1,6})\s+(.+)$/);
                if (t === "---") {
                  nodes.push(<div key={i} className="my-3 h-px w-full bg-[var(--rl-line-strong)]" />);
                } else if (headingMatch) {
                  const level = headingMatch[1].length;
                  const headingText = headingMatch[2];
                  if (level === 1) {
                    nodes.push(
                      <h1
                        key={i}
                        className="pt-2 text-xl font-bold text-[var(--rl-accent)]"
                        dangerouslySetInnerHTML={{ __html: renderInlineMathAndText(headingText) }}
                      />
                    );
                  } else if (level === 2) {
                    nodes.push(
                      <h2
                        key={i}
                        className="border-b border-[var(--rl-line)] pt-3 pb-1 text-lg font-bold text-[var(--rl-ink)]"
                        dangerouslySetInnerHTML={{ __html: renderInlineMathAndText(headingText) }}
                      />
                    );
                  } else if (level === 3) {
                    nodes.push(
                      <h3
                        key={i}
                        className="mt-3.5 mb-1 border-l-2 border-[var(--rl-accent)] pl-2.5 text-[14.5px] font-bold text-[var(--rl-ink)]"
                        dangerouslySetInnerHTML={{ __html: renderInlineMathAndText(headingText) }}
                      />
                    );
                  } else {
                    const cls =
                      level === 4
                        ? "pt-1.5 text-[14px] font-bold text-[var(--rl-ink)]"
                        : "pt-1 text-xs font-semibold text-[var(--rl-ink-2)]";
                    nodes.push(
                      <h4
                        key={i}
                        className={cls}
                        dangerouslySetInnerHTML={{ __html: renderInlineMathAndText(headingText) }}
                      />
                    );
                  }
                } else if (t.startsWith(">")) {
                  const quoteLines: string[] = [];
                  while (i < rawLines.length && rawLines[i].trim().startsWith(">")) {
                    quoteLines.push(rawLines[i].trim().slice(1).trim());
                    i += 1;
                  }
                  const firstLine = quoteLines[0] ?? "";
                  const calloutMatch = firstLine.match(/^\[!(IMPORTANT|TIP|WARNING|NOTE)\]\s*(.*)$/i);
                  if (calloutMatch) {
                    const kind = calloutMatch[1].toUpperCase();
                    const labelMap: Record<string, string> = {
                      IMPORTANT: "核心考点 / 重点提醒",
                      TIP: "学习技巧",
                      WARNING: "易错警示",
                      NOTE: "补充说明",
                    };
                    const restLines = [calloutMatch[2].trim(), ...quoteLines.slice(1)].filter(Boolean);
                    nodes.push(
                      <blockquote
                        key={`bq_${i}`}
                        className="my-2 border-l-2 border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] px-3.5 py-2.5 text-[13.5px] leading-relaxed text-[var(--rl-ink)]"
                      >
                        <div className="mb-1 font-mono-tech text-[11px] font-bold tracking-wide text-[var(--rl-accent)]">
                          {labelMap[kind] ?? kind}
                        </div>
                        <div className="space-y-1">
                          {restLines.map((rl, rIdx) => (
                            <div key={rIdx} dangerouslySetInnerHTML={{ __html: renderInlineMathAndText(rl) }} />
                          ))}
                        </div>
                      </blockquote>
                    );
                  } else {
                    nodes.push(
                      <blockquote
                        key={`bq_${i}`}
                        className="my-2 space-y-1 border-l-2 border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] px-3.5 py-2 text-[13.5px] leading-relaxed text-[var(--rl-ink)]"
                      >
                        {quoteLines.filter(Boolean).map((ql, qIdx) => (
                          <div key={qIdx} dangerouslySetInnerHTML={{ __html: renderInlineMathAndText(ql) }} />
                        ))}
                      </blockquote>
                    );
                  }
                  continue;
                } else {
                  const imgMatch = t.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
                  const olMatch = t.match(/^(\d+)\.\s+(.*)$/);
                  const ulMatch = rawLine.match(/^(\s*)[-*]\s+(.*)$/);
                  if (imgMatch) {
                    nodes.push(
                      <div key={i} className="my-2 border border-[var(--rl-line)] bg-[var(--rl-field)] p-2">
                        <img src={imgMatch[2]} alt={imgMatch[1]} className="max-h-72 w-auto object-contain" />
                      </div>
                    );
                  } else if (olMatch) {
                    nodes.push(
                      <div key={i} className="flex gap-2 pl-2">
                        <span className="shrink-0 font-mono-tech font-semibold text-[var(--rl-accent)]">
                          {olMatch[1]}.
                        </span>
                        <span dangerouslySetInnerHTML={{ __html: renderInlineMathAndText(olMatch[2].trim()) }} />
                      </div>
                    );
                  } else if (ulMatch) {
                    const indentLevel = Math.min(3, Math.floor(ulMatch[1].length / 2));
                    nodes.push(
                      <div key={i} className="flex gap-2" style={{ paddingLeft: `${8 + indentLevel * 16}px` }}>
                        <span className="text-[var(--rl-accent)]">{indentLevel > 0 ? "◦" : "•"}</span>
                        <span dangerouslySetInnerHTML={{ __html: renderInlineMathAndText(ulMatch[2].trim()) }} />
                      </div>
                    );
                  } else {
                    nodes.push(
                      <p key={i} dangerouslySetInnerHTML={{ __html: renderInlineMathAndText(t) }} />
                    );
                  }
                }
                i += 1;
              }
              return nodes;
            })()}
          </div>
        );
      })}
    </div>
  );
};
