import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, Lock, Maximize2, Minimize2, Plus, Save, Undo2 } from "lucide-react";
import { RhinePanelFrame } from "../RhineDecorations";
import { RichNotePreview } from "../RichNotePreview";
import { TechTooltip } from "../TechTooltip";
import type { ScrollSyncTarget, SessionDetail } from "../WorkbenchView";

interface NoteEditorPanelProps {
  sessionKey?: string;
  notesDraft: string;
  setNotesDraft: React.Dispatch<React.SetStateAction<string>>;
  richNotesEnabled: boolean;
  expanded?: boolean;
  onToggleExpand?: () => void;
  slides?: SessionDetail["slides"];
  linkedTimeSec?: number;
  syncPulse?: number;
  syncScroll?: boolean;
  scrollSyncTarget?: ScrollSyncTarget | null;
  totalDurationSec?: number;
  onPanelScrollSync?: (
    source: "slides" | "editor" | "transcript",
    timeSec: number,
    slideIndex: number | null,
    ratio: number
  ) => void;
  seekTo: (sec: number) => void;
  seekToSlide: (slideNum: number) => void;
  onSaveNotes: () => void;
  onOpenSketch: () => void;
  renderHeader: (extra?: React.ReactNode) => React.ReactNode;
}

export const NoteEditorPanel: React.FC<NoteEditorPanelProps> = ({
  sessionKey,
  notesDraft,
  setNotesDraft,
  richNotesEnabled,
  expanded = false,
  onToggleExpand,
  slides = [],
  linkedTimeSec = 0,
  syncPulse = 0,
  syncScroll = false,
  scrollSyncTarget = null,
  totalDurationSec = 0,
  onPanelScrollSync,
  seekTo,
  seekToSlide,
  onSaveNotes,
  onOpenSketch,
  renderHeader,
}) => {
  const [noteMode, setNoteMode] = useState<"edit" | "preview" | "split">("preview");
  const [insertOpen, setInsertOpen] = useState(false);
  const [insertTarget, setInsertTarget] = useState<string>("end");
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const insertRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const previewScrollRef = useRef<HTMLDivElement | null>(null);
  const ignoreScrollUntilRef = useRef(0);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const headings = useMemo(() => {
    const lines = notesDraft.split(/\r?\n/);
    const out: Array<{ lineIdx: number; label: string }> = [];
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^(#{1,3})\s+(.+)$/);
      if (m) {
        out.push({ lineIdx: i, label: `${m[1]} ${m[2].trim().slice(0, 22)}` });
      }
    }
    return out;
  }, [notesDraft]);

  useEffect(() => {
    setUndoStack([]);
  }, [sessionKey]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (insertRef.current && !insertRef.current.contains(e.target as Node)) {
        setInsertOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const applyDraftMutation = (nextText: string) => {
    setUndoStack((stk) => [...stk.slice(-14), notesDraft]);
    setNotesDraft(nextText);
  };

  const handleUndo = () => {
    setUndoStack((stk) => {
      if (stk.length === 0) return stk;
      const prev = stk[stk.length - 1];
      setNotesDraft(prev);
      return stk.slice(0, -1);
    });
  };

  const insertAtSelectedTarget = (rawSnippet: string) => {
    const snippet = rawSnippet.trim();
    const ta = textareaRef.current;
    if (insertTarget === "cursor" && ta && noteMode !== "preview") {
      const start = ta.selectionStart ?? notesDraft.length;
      const end = ta.selectionEnd ?? start;
      const next = `${notesDraft.slice(0, start)}\n\n${snippet}\n\n${notesDraft.slice(end)}`;
      applyDraftMutation(next);
      return;
    }
    if (insertTarget === "start") {
      applyDraftMutation(`${snippet}\n\n${notesDraft}`.trim());
      return;
    }
    if (insertTarget.startsWith("heading:")) {
      const lineIdx = Number(insertTarget.slice("heading:".length));
      const lines = notesDraft.split(/\r?\n/);
      if (Number.isInteger(lineIdx) && lineIdx >= 0 && lineIdx < lines.length) {
        const before = lines.slice(0, lineIdx + 1).join("\n");
        const after = lines.slice(lineIdx + 1).join("\n");
        applyDraftMutation(`${before}\n\n${snippet}\n${after}`);
        return;
      }
    }
    applyDraftMutation(notesDraft ? `${notesDraft.trimEnd()}\n\n${snippet}\n` : `${snippet}\n`);
  };

  const insertProtectedBlock = () => {
    const snippet =
      "<!-- USER_LOCK_START -->\n### 我的手写心得（AI 重生成保护区）\n\n- \n<!-- USER_LOCK_END -->";
    insertAtSelectedTarget(snippet);
  };

  const insertSnippet = (snippet: string) => {
    insertAtSelectedTarget(snippet);
    setInsertOpen(false);
  };

  const handleDeleteBlock = (rawBlock: string) => {
    const idx = notesDraft.indexOf(rawBlock);
    if (idx < 0) return;
    const before = notesDraft.slice(0, idx).replace(/\n{3,}$/, "\n\n");
    const after = notesDraft.slice(idx + rawBlock.length).replace(/^\n{3,}/, "\n\n");
    applyDraftMutation(`${before}${after}`.trim());
  };

  const handleEditBlock = (rawBlock: string) => {
    const idx = notesDraft.indexOf(rawBlock);
    if (noteMode === "preview") {
      setNoteMode("split");
    }
    if (idx >= 0) {
      window.setTimeout(() => {
        const ta = textareaRef.current;
        if (ta) {
          ta.focus();
          ta.setSelectionRange(idx, idx + rawBlock.length);
        }
      }, 60);
    }
  };

  useEffect(() => {
    if (syncPulse <= 0 || noteMode === "edit") return;
    const container = previewScrollRef.current;
    if (!container) return;
    ignoreScrollUntilRef.current = Date.now() + 1400;
    const buttons = Array.from(
      container.querySelectorAll<HTMLButtonElement>("button[data-seek-sec]")
    );
    let bestBtn: HTMLButtonElement | null = null;
    let bestDiff = Infinity;
    for (const btn of buttons) {
      const secAttr = btn.getAttribute("data-seek-sec");
      if (secAttr === null) continue;
      const sec = Number(secAttr);
      if (!Number.isFinite(sec)) continue;
      const diff = Math.abs(sec - linkedTimeSec);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestBtn = btn;
      }
    }
    if (bestBtn && bestDiff <= 600) {
      const cRect = container.getBoundingClientRect();
      const bRect = bestBtn.getBoundingClientRect();
      const targetTop =
        container.scrollTop + (bRect.top - cRect.top) - container.clientHeight / 2 + bRect.height / 2;
      container.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
      bestBtn.classList.add("ring-2", "ring-[var(--rl-accent)]");
      const highlighted = bestBtn;
      window.setTimeout(() => {
        highlighted.classList.remove("ring-2", "ring-[var(--rl-accent)]");
      }, 1200);
    } else if (totalDurationSec > 0) {
      const ratio = Math.min(1, Math.max(0, linkedTimeSec / totalDurationSec));
      const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
      container.scrollTo({ top: maxTop * ratio, behavior: "smooth" });
    }
  }, [syncPulse, linkedTimeSec]);

  useEffect(() => {
    if (!syncScroll || !scrollSyncTarget || scrollSyncTarget.source === "editor") return;
    const container = previewScrollRef.current;
    if (!container) return;

    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    ignoreScrollUntilRef.current = Date.now() + 1400;
    const buttons = Array.from(
      container.querySelectorAll<HTMLButtonElement>("button[data-seek-sec], button[data-seek-slide]")
    );
    let bestBtn: HTMLButtonElement | null = null;
    let bestScore = Infinity;

    // 回看段落优先按真实时间戳定位，避免同页编号压倒时间戳把笔记拉回首次出现位置
    if (scrollSyncTarget.timeSec > 0) {
      for (const btn of buttons) {
        const secAttr = btn.getAttribute("data-seek-sec");
        if (secAttr === null) continue;
        const sec = Number(secAttr);
        const diff = Math.abs(sec - scrollSyncTarget.timeSec);
        if (Number.isFinite(sec) && diff < bestScore && diff <= 150) {
          bestScore = diff;
          bestBtn = btn;
        }
      }
    }
    if (!bestBtn && scrollSyncTarget.slideIndex) {
      for (const btn of buttons) {
        const slAttr = btn.getAttribute("data-seek-slide");
        if (slAttr === null) continue;
        const slIdx = Number(slAttr);
        const diff = Math.abs(slIdx - scrollSyncTarget.slideIndex);
        if (Number.isFinite(slIdx) && diff < bestScore && diff <= 2) {
          bestScore = diff;
          bestBtn = btn;
        }
      }
    }

    if (bestBtn) {
      const cRect = container.getBoundingClientRect();
      const bRect = bestBtn.getBoundingClientRect();
      const targetTop =
        container.scrollTop + (bRect.top - cRect.top) - container.clientHeight / 2 + bRect.height / 2;
      container.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
    } else {
      const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
      container.scrollTo({ top: maxTop * scrollSyncTarget.ratio, behavior: "smooth" });
    }
  }, [syncScroll, scrollSyncTarget]);

  const handlePreviewScroll = () => {
    if (!syncScroll || !onPanelScrollSync) return;
    if (Date.now() < ignoreScrollUntilRef.current) return;
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      const container = previewScrollRef.current;
      if (!container) return;
      const maxTop = Math.max(1, container.scrollHeight - container.clientHeight);
      const ratio = container.scrollTop / maxTop;
      const rect = container.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;

      let bestTime = totalDurationSec > 0 ? ratio * totalDurationSec : 0;
      let bestSlide: number | null = null;
      let bestDist = Infinity;

      const buttons = Array.from(
        container.querySelectorAll<HTMLButtonElement>("button[data-seek-sec], button[data-seek-slide]")
      );
      for (const btn of buttons) {
        const bRect = btn.getBoundingClientRect();
        const dist = Math.abs(bRect.top + bRect.height / 2 - midY);
        if (dist > rect.height * 0.65) continue;

        const secAttr = btn.getAttribute("data-seek-sec");
        if (secAttr !== null && dist < bestDist) {
          const sec = Number(secAttr);
          if (Number.isFinite(sec)) {
            bestDist = dist;
            bestTime = sec;
            const slIdx = slides.findIndex((sl) =>
              (sl.segments ?? []).some((seg) => bestTime >= seg.start_sec - 1 && bestTime <= seg.end_sec + 1)
            );
            if (slIdx >= 0) bestSlide = slIdx + 1;
          }
        }
        const slAttr = btn.getAttribute("data-seek-slide");
        if (slAttr !== null && dist < bestDist) {
          const idx = Number(slAttr);
          if (Number.isFinite(idx)) {
            bestDist = dist;
            bestSlide = idx;
            const segStart = slides[idx - 1]?.segments?.[0]?.start_sec;
            if (typeof segStart === "number") bestTime = segStart;
          }
        }
      }

      onPanelScrollSync("editor", bestTime, bestSlide, ratio);
    }, 110);
  };

  return (
    <RhinePanelFrame className={`flex flex-col p-4 ${expanded ? "h-[80vh]" : "h-[66vh]"}`}>
      {renderHeader(
        <div className="flex flex-wrap items-center gap-1.5">
          <TechTooltip termKey="rich_preview">
            <div className="flex items-center border border-[var(--rl-line)] bg-[var(--rl-field)] p-0.5">
              {(["edit", "split", "preview"] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => setNoteMode(m)}
                  className={`px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                    noteMode === m
                      ? "bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]"
                      : "text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
                  }`}
                >
                  {m === "edit" ? "源码" : m === "split" ? "双栏" : "预览"}
                </button>
              ))}
            </div>
          </TechTooltip>

          {richNotesEnabled && (
            <div ref={insertRef} className="relative">
                <button
                  type="button"
                  onClick={() => setInsertOpen((v) => !v)}
                  className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-0.5 text-[11px] font-medium text-[var(--rl-ink-2)] transition-colors hover:border-[var(--rl-accent)]"
                >
                  <Plus className="h-3 w-3 text-[var(--rl-accent)]" />
                  <span>插入富媒体</span>
                  <ChevronDown className="h-3 w-3 text-[var(--rl-muted)]" />
                </button>
                <AnimatePresence>
                  {insertOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                      className="absolute right-0 top-7 z-30 w-56 border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] p-1.5 shadow-[0_12px_32px_var(--rl-shadow)]"
                    >
                    <div className="mb-1.5 border-b border-[var(--rl-line)] pb-1.5">
                      <div className="mb-1 px-1 font-mono-tech text-[11px] text-[var(--rl-muted)]">
                        插入位置（可选小节 / 光标）：
                      </div>
                      <select
                        value={insertTarget}
                        onChange={(e) => setInsertTarget(e.target.value)}
                        className="w-full border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-1 text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
                      >
                        {noteMode !== "preview" && <option value="cursor">当前光标位置</option>}
                        <option value="end">笔记末尾追加</option>
                        <option value="start">笔记开头插入</option>
                        {headings.map((h) => (
                          <option key={h.lineIdx} value={`heading:${h.lineIdx}`}>
                            小节后：{h.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        insertSnippet(
                          `\n\n\`\`\`mermaid\nflowchart LR\n  A[核心概念] --> B[推导公式]\n  B --> C[典型例题]\n\`\`\`\n`
                        )
                      }
                      className="block w-full px-2.5 py-1.5 text-left text-xs text-[var(--rl-ink)] hover:bg-[var(--rl-surface-soft)]"
                    >
                      + 流程图 (Mermaid)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        insertSnippet(`\n\n\`\`\`3d\n{"type":"surface","title":"3D 动态曲面模型"}\n\`\`\`\n`)
                      }
                      className="block w-full px-2.5 py-1.5 text-left text-xs text-[var(--rl-ink)] hover:bg-[var(--rl-surface-soft)]"
                    >
                      + 3D 交互模型
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        insertSnippet(
                          `\n\n\`\`\`interactive\n{"type":"fourier","title":"傅里叶级数波形叠加"}\n\`\`\`\n`
                        )
                      }
                      className="block w-full px-2.5 py-1.5 text-left text-xs text-[var(--rl-ink)] hover:bg-[var(--rl-surface-soft)]"
                    >
                      + 交互波形动画
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        insertSnippet(
                          `\n\n\`\`\`echarts\n{"xAxis":{"type":"category","data":["T1","T2","T3","T4"]},"yAxis":{"type":"value"},"series":[{"type":"line","smooth":true,"data":[12,28,22,40]}]}\n\`\`\`\n`
                        )
                      }
                      className="block w-full px-2.5 py-1.5 text-left text-xs text-[var(--rl-ink)] hover:bg-[var(--rl-surface-soft)]"
                    >
                      + 数据图表 (ECharts)
                    </button>
                    <div className="my-1 border-t border-[var(--rl-line)]" />
                    <TechTooltip termKey="sketch_pad">
                      <button
                        type="button"
                        onClick={() => {
                          setInsertOpen(false);
                          onOpenSketch();
                        }}
                        className="block w-full px-2.5 py-1.5 text-left text-xs font-medium text-[var(--rl-accent)] hover:bg-[var(--rl-surface-soft)]"
                      >
                        + 打开手绘白板
                      </button>
                    </TechTooltip>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
          )}
          {undoStack.length > 0 && (
            <button
              type="button"
              onClick={handleUndo}
              title="撤回上一步插入或删除"
              className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-0.5 text-[11px] text-[var(--rl-accent)] transition-colors hover:border-[var(--rl-accent)]"
            >
              <Undo2 className="h-3 w-3" /> 撤回
            </button>
          )}
          <TechTooltip termKey="note_protect_lock">
            <button
              onClick={insertProtectedBlock}
              className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-0.5 text-[11px] text-[var(--rl-ink-2)] transition-colors hover:border-[var(--rl-accent)]"
            >
              <Lock className="h-3 w-3 text-[var(--rl-muted)]" /> 保护区
            </button>
          </TechTooltip>
          {onToggleExpand && (
            <TechTooltip compact label={expanded ? "还原笔记大小" : "全宽放大精读笔记"}>
              <button
                type="button"
                onClick={onToggleExpand}
                className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-0.5 text-[11px] text-[var(--rl-ink-2)] transition-colors hover:border-[var(--rl-accent)]"
              >
                {expanded ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
                <span>{expanded ? "还原" : "放大"}</span>
              </button>
            </TechTooltip>
          )}
          <button
            onClick={onSaveNotes}
            className="flex items-center gap-1 bg-[var(--rl-signal)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--rl-signal-ink)] transition-colors hover:bg-[var(--rl-accent)]"
          >
            <Save className="h-3 w-3" /> 保存
          </button>
        </div>
      )}
      <div className={`grid min-h-0 flex-1 gap-3 ${noteMode === "split" ? "grid-cols-1 xl:grid-cols-2" : "grid-cols-1"}`}>
        {noteMode !== "preview" && (
          <textarea
            ref={textareaRef}
            value={notesDraft}
            onChange={(e) => setNotesDraft(e.target.value)}
            placeholder="暂无笔记内容，完成语音转写与 AI 笔记生成后将自动显示在这里..."
            className="min-h-0 h-full w-full resize-none border border-[var(--rl-line)] bg-[var(--rl-field)] p-4 font-mono-tech text-[13.5px] leading-[1.7] text-[var(--rl-ink)] transition-colors focus:border-[var(--rl-accent)] focus:outline-none"
          />
        )}
        {noteMode !== "edit" && (
          <div
            ref={previewScrollRef}
            onScroll={handlePreviewScroll}
            className="min-h-0 h-full overflow-y-auto border border-[var(--rl-line)] bg-[var(--rl-field)] px-5 py-4"
          >
            <RichNotePreview
              markdown={notesDraft}
              onSeekTimestamp={(sec) => seekTo(sec)}
              onSeekSlide={(slideNum) => seekToSlide(slideNum)}
              onEditBlock={handleEditBlock}
              onDeleteBlock={handleDeleteBlock}
            />
          </div>
        )}
      </div>
    </RhinePanelFrame>
  );
};
