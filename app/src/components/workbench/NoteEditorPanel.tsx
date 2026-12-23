import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, Lock, Maximize2, Minimize2, Plus, Save, Undo2 } from "lucide-react";
import { RhinePanelFrame, RhineSelect } from "../RhineDecorations";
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
  const [isDirty, setIsDirty] = useState(false);
  const insertRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const previewScrollRef = useRef<HTMLDivElement | null>(null);
  const ignoreScrollUntilRef = useRef(0);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const persistScrollTimerRef = useRef<number | null>(null);

  const readSavedNoteScroll = (key?: string): number => {
    if (!key) return 0;
    try {
      const raw = localStorage.getItem("yanhe.workbenchNoteScrollMap");
      const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
      const val = map[key];
      return typeof val === "number" && Number.isFinite(val) && val > 0 ? val : 0;
    } catch {
      return 0;
    }
  };

  const writeSavedNoteScroll = (key: string | undefined, top: number) => {
    if (!key) return;
    try {
      const raw = localStorage.getItem("yanhe.workbenchNoteScrollMap");
      const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
      map[key] = Math.round(top);
      const keys = Object.keys(map);
      if (keys.length > 80) delete map[keys[0]];
      localStorage.setItem("yanhe.workbenchNoteScrollMap", JSON.stringify(map));
    } catch {
      // ignore
    }
  };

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
    setIsDirty(false);
  }, [sessionKey]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        setIsDirty(false);
        onSaveNotes();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onSaveNotes]);

  const restoredScrollRef = useRef<string>("");

  useEffect(() => {
    if (!sessionKey || noteMode === "edit" || !notesDraft.trim()) return;
    const restoreKey = `${sessionKey}::${noteMode}`;
    if (restoredScrollRef.current === restoreKey) return;
    restoredScrollRef.current = restoreKey;
    const savedTop = readSavedNoteScroll(sessionKey);
    ignoreScrollUntilRef.current = Date.now() + 260;
    const apply = () => {
      if (previewScrollRef.current) {
        previewScrollRef.current.scrollTop = savedTop;
      }
    };
    const raf = window.requestAnimationFrame(apply);
    const t2 = window.setTimeout(apply, 140);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(t2);
    };
  }, [sessionKey, noteMode, notesDraft]);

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
    setIsDirty(true);
  };

  const handleUndo = () => {
    setUndoStack((stk) => {
      if (stk.length === 0) return stk;
      const prev = stk[stk.length - 1];
      setNotesDraft(prev);
      setIsDirty(true);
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

  const computeAnchorScrollTop = (container: HTMLElement, btn: HTMLButtonElement): number => {
    const cRect = container.getBoundingClientRect();
    const topPad = Math.min(56, Math.max(28, container.clientHeight * 0.08));
    const bRect = btn.getBoundingClientRect();
    let targetEl: HTMLElement = btn;

    const blockEl = btn.closest<HTMLElement>("h1, h2, h3, h4, p, li, blockquote");
    if (blockEl && container.contains(blockEl)) {
      if (/^H[1-4]$/.test(blockEl.tagName)) {
        targetEl = blockEl;
      } else {
        const prev = blockEl.previousElementSibling as HTMLElement | null;
        if (prev && /^H[1-4]$/.test(prev.tagName)) {
          const prevRect = prev.getBoundingClientRect();
          if (bRect.top - prevRect.top <= 180) {
            targetEl = prev;
          }
        }
      }
    }

    const tRect = targetEl.getBoundingClientRect();
    return Math.max(0, container.scrollTop + (tRect.top - cRect.top) - topPad);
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
      const targetTop = computeAnchorScrollTop(container, bestBtn);
      container.scrollTo({ top: targetTop, behavior: "smooth" });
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
      const targetTop = computeAnchorScrollTop(container, bestBtn);
      container.scrollTo({ top: targetTop, behavior: "smooth" });
    } else {
      const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
      container.scrollTo({ top: maxTop * scrollSyncTarget.ratio, behavior: "smooth" });
    }
  }, [syncScroll, scrollSyncTarget]);

  const handlePreviewScroll = () => {
    if (Date.now() < ignoreScrollUntilRef.current) return;
    const containerEl = previewScrollRef.current;
    if (containerEl && sessionKey) {
      const top = containerEl.scrollTop;
      if (persistScrollTimerRef.current) window.clearTimeout(persistScrollTimerRef.current);
      persistScrollTimerRef.current = window.setTimeout(() => {
        writeSavedNoteScroll(sessionKey, top);
      }, 150);
    }
    if (!syncScroll || !onPanelScrollSync) return;
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      const container = previewScrollRef.current;
      if (!container) return;
      const maxTop = Math.max(1, container.scrollHeight - container.clientHeight);
      const ratio = container.scrollTop / maxTop;
      const rect = container.getBoundingClientRect();
      // Align reading trigger line near the top (~22%) to match computeAnchorScrollTop.
      const triggerY = rect.top + Math.min(140, Math.max(56, rect.height * 0.22));

      let bestTime = totalDurationSec > 0 ? ratio * totalDurationSec : 0;
      let bestSlide: number | null = null;

      const buttons = Array.from(
        container.querySelectorAll<HTMLButtonElement>("button[data-seek-sec], button[data-seek-slide]")
      );
      // Pick the last anchor that has crossed the upper reading line so the active section stays in view.
      let chosenBtn: HTMLButtonElement | null = null;
      for (const btn of buttons) {
        const bRect = btn.getBoundingClientRect();
        const bCenter = bRect.top + bRect.height / 2;
        if (bCenter <= triggerY) {
          chosenBtn = btn;
        } else {
          break;
        }
      }
      if (!chosenBtn && buttons.length > 0) {
        const firstRect = buttons[0].getBoundingClientRect();
        if (firstRect.top < rect.bottom) {
          chosenBtn = buttons[0];
        }
      }

      if (chosenBtn) {
        const secAttr = chosenBtn.getAttribute("data-seek-sec");
        if (secAttr !== null) {
          const sec = Number(secAttr);
          if (Number.isFinite(sec)) {
            bestTime = sec;
            const slIdx = slides.findIndex((sl) =>
              (sl.segments ?? []).some((seg) => bestTime >= seg.start_sec - 1 && bestTime <= seg.end_sec + 1)
            );
            if (slIdx >= 0) bestSlide = slIdx + 1;
          }
        }
        const slAttr = chosenBtn.getAttribute("data-seek-slide");
        if (slAttr !== null) {
          const idx = Number(slAttr);
          if (Number.isFinite(idx)) {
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
    <RhinePanelFrame className="flex h-full min-h-0 flex-col p-4">
      {renderHeader(
        <div className="flex flex-wrap items-center gap-1.5">
          <TechTooltip compact label="切换源码 / 双栏 / 富文本预览">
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
                      <RhineSelect
                        value={insertTarget}
                        onChange={setInsertTarget}
                        options={[
                          ...(noteMode !== "preview" ? [{ value: "cursor", label: "当前光标位置" }] : []),
                          { value: "end", label: "笔记末尾追加" },
                          { value: "start", label: "笔记开头插入" },
                          ...headings.map((h) => ({
                            value: `heading:${h.lineIdx}`,
                            label: `小节后：${h.label}`,
                          })),
                        ]}
                      />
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
                    <TechTooltip compact label="打开手绘草稿白板">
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
            <TechTooltip compact label="撤回上一步插入或删除">
              <button
                type="button"
                onClick={handleUndo}
                className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-0.5 text-[11px] text-[var(--rl-accent)] transition-colors hover:border-[var(--rl-accent)]"
              >
                <Undo2 className="h-3 w-3" /> 撤回
              </button>
            </TechTooltip>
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
          <TechTooltip compact label="保存笔记" shortcut="Ctrl+S">
            <button
              onClick={() => {
                setIsDirty(false);
                onSaveNotes();
              }}
              className="flex items-center gap-1 bg-[var(--rl-signal)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--rl-signal-ink)] transition-colors hover:bg-[var(--rl-accent)]"
            >
              {isDirty && (
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--rl-warn)]" aria-label="有未保存修改" />
              )}
              <Save className="h-3 w-3" /> {isDirty ? "保存*" : "保存"}
            </button>
          </TechTooltip>
        </div>
      )}
      <div className={`grid min-h-0 flex-1 gap-3 ${noteMode === "split" ? "grid-cols-1 xl:grid-cols-2" : "grid-cols-1"}`}>
        {noteMode !== "preview" && (
          <textarea
            ref={textareaRef}
            value={notesDraft}
            onChange={(e) => {
              setNotesDraft(e.target.value);
              setIsDirty(true);
            }}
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
