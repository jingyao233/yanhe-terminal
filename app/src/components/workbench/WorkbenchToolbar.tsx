import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, Download, ExternalLink, FileText, Link2, Tag } from "lucide-react";
import { TechTooltip } from "../TechTooltip";
import type { SessionDetail } from "../WorkbenchView";

export type ModuleId = "slides" | "editor" | "transcript" | "ai" | "video" | "toolbox";

const SERENE_EASE = [0.22, 1, 0.36, 1] as const;

interface WorkbenchToolbarProps {
  courses: any[];
  activeCourse: any;
  courseSessions: any[];
  activeSessionDir: string | null;
  activeSessIndex: number;
  activeSessObj: any;
  setActiveSessionDir: (dir: string) => void;
  moduleOrder: ModuleId[];
  visibleModules: Record<ModuleId, boolean>;
  toggleModule: (id: ModuleId) => void;
  metaLabels: Record<ModuleId, string>;
  hasVideo: boolean;
  studyLoopEnabled?: boolean;
  sessionDetail: SessionDetail | null;
  onExport: (fmt: "pdf" | "pptx" | "docx" | "md" | "txt" | "srt") => void;
  onExportHandout: () => void;
  handoutBusy: boolean;
  onApplyStudyPreset: () => void;
  onResetLayout: () => void;
  syncScroll: boolean;
  onToggleSyncScroll: () => void;
}

export const WorkbenchToolbar: React.FC<WorkbenchToolbarProps> = ({
  courses,
  activeCourse,
  courseSessions,
  activeSessionDir,
  activeSessIndex,
  activeSessObj,
  setActiveSessionDir,
  moduleOrder,
  visibleModules,
  toggleModule,
  metaLabels,
  hasVideo,
  studyLoopEnabled = true,
  sessionDetail,
  onExport,
  onExportHandout,
  handoutBusy,
  onApplyStudyPreset,
  onResetLayout,
  syncScroll,
  onToggleSyncScroll,
}) => {
  const [coursePickerOpen, setCoursePickerOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [hotwordsOpen, setHotwordsOpen] = useState(false);
  const [hotwordsPos, setHotwordsPos] = useState<{ top: number; left: number; maxHeight: number }>({
    top: 80,
    left: 16,
    maxHeight: 320,
  });
  const coursePickerRef = useRef<HTMLDivElement | null>(null);
  const switcherRef = useRef<HTMLDivElement | null>(null);
  const exportRef = useRef<HTMLDivElement | null>(null);
  const hotwordsRef = useRef<HTMLDivElement | null>(null);
  const hotwordsPopoverRef = useRef<HTMLDivElement | null>(null);

  const updateHotwordsPosition = () => {
    const anchor = hotwordsRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const popoverWidth = Math.min(320, window.innerWidth - 24);
    const left = Math.max(12, Math.min(rect.right - popoverWidth, window.innerWidth - popoverWidth - 12));
    const top = Math.min(rect.bottom + 8, window.innerHeight - 160);
    const maxHeight = Math.max(160, window.innerHeight - top - 16);
    setHotwordsPos({ top, left, maxHeight });
  };

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (coursePickerRef.current && !coursePickerRef.current.contains(target)) {
        setCoursePickerOpen(false);
      }
      if (switcherRef.current && !switcherRef.current.contains(target)) {
        setSwitcherOpen(false);
      }
      if (exportRef.current && !exportRef.current.contains(target)) {
        setExportOpen(false);
      }
      if (
        hotwordsRef.current &&
        !hotwordsRef.current.contains(target) &&
        (!hotwordsPopoverRef.current || !hotwordsPopoverRef.current.contains(target))
      ) {
        setHotwordsOpen(false);
      }
    };
    const onResize = () => {
      if (hotwordsOpen) updateHotwordsPosition();
    };
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("resize", onResize);
    };
  }, [hotwordsOpen]);

  return (
    <>
      <div className="relative z-30 flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--rl-line)] pb-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-mono-tech text-[11px] font-medium text-[var(--rl-accent)]">
            03 // WORKBENCH
          </span>

          {/* Split Course (Front) & Session (Back) Switcher */}
          <div className="flex items-center">
            <div ref={coursePickerRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setCoursePickerOpen((v) => !v);
                  setSwitcherOpen(false);
                }}
                title="点击切换课程"
                className="flex h-8 items-center gap-1.5 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 text-left transition-colors hover:border-[var(--rl-accent)]"
              >
                <span className="max-w-[130px] truncate font-mono-tech text-[10.5px] font-semibold text-[var(--rl-accent)]">
                  {activeCourse?.course_name || "未选课程"}
                </span>
                <ChevronDown
                  className={`h-3 w-3 text-[var(--rl-muted)] transition-transform duration-200 ${
                    coursePickerOpen ? "rotate-180 text-[var(--rl-accent)]" : ""
                  }`}
                />
              </button>

              <AnimatePresence>
                {coursePickerOpen && courses.length > 0 && (
                  <motion.div
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16, ease: SERENE_EASE }}
                    className="absolute left-0 top-9 z-40 w-64 border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] p-1.5 shadow-[0_16px_40px_var(--rl-shadow)] backdrop-blur-md"
                  >
                    <div className="mb-1 flex items-center justify-between border-b border-[var(--rl-line)] px-2 py-1 font-mono-tech text-[10px] text-[var(--rl-muted)]">
                      <span>全部课程</span>
                      <span>{courses.length} 门</span>
                    </div>
                    <div className="max-h-64 space-y-1 overflow-y-auto">
                      {courses.map((c: any) => {
                        const isCurCourse = c.course_name === activeCourse?.course_name;
                        const firstSess = c.sessions?.[0];
                        return (
                          <button
                            key={`${c.semester}-${c.course_name}`}
                            disabled={!firstSess}
                            onClick={() => {
                              if (firstSess?.path) {
                                setActiveSessionDir(firstSess.path);
                              }
                              setCoursePickerOpen(false);
                            }}
                            className={`flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left text-xs transition-colors disabled:opacity-45 ${
                              isCurCourse
                                ? "bg-[var(--rl-signal)] font-semibold text-[var(--rl-signal-ink)]"
                                : "text-[var(--rl-ink)] hover:bg-[var(--rl-surface-soft)]"
                            }`}
                          >
                            <span className="truncate">{c.course_name}</span>
                            <span
                              className={`shrink-0 font-mono-tech text-[10px] ${
                                isCurCourse ? "opacity-85" : "text-[var(--rl-muted)]"
                              }`}
                            >
                              {c.sessions?.length ?? 0} 节
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div ref={switcherRef} className="relative -ml-px">
              <button
                type="button"
                onClick={() => {
                  setSwitcherOpen((v) => !v);
                  setCoursePickerOpen(false);
                }}
                title="点击切换本课程节次"
                className="flex h-8 items-center gap-2 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 text-left transition-colors hover:z-10 hover:border-[var(--rl-accent)]"
              >
                <span className="max-w-[200px] truncate text-xs font-semibold text-[var(--rl-ink)]">
                  {activeSessObj?.meta?.primary_title || activeSessObj?.label || "暂无课次"}
                </span>
                {courseSessions.length > 0 && (
                  <span className="font-mono-tech text-[10px] text-[var(--rl-muted)]">
                    {String(Math.max(1, activeSessIndex + 1)).padStart(2, "0")}/
                    {String(courseSessions.length).padStart(2, "0")}
                  </span>
                )}
                <ChevronDown
                  className={`h-3.5 w-3.5 text-[var(--rl-muted)] transition-transform duration-200 ${
                    switcherOpen ? "rotate-180 text-[var(--rl-accent)]" : ""
                  }`}
                />
              </button>

              <AnimatePresence>
                {switcherOpen && courseSessions.length > 0 && (
                  <motion.div
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16, ease: SERENE_EASE }}
                    className="absolute left-0 top-9 z-40 w-80 border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] p-1.5 shadow-[0_16px_40px_var(--rl-shadow)] backdrop-blur-md"
                  >
                    <div className="mb-1 flex items-center justify-between border-b border-[var(--rl-line)] px-2 py-1 font-mono-tech text-[10px] text-[var(--rl-muted)]">
                      <span>{activeCourse?.course_name} · 本课程课次</span>
                      <span>{courseSessions.length} 节</span>
                    </div>
                    <div className="max-h-64 space-y-1 overflow-y-auto">
                      {courseSessions.map((s: any, idx: number) => {
                        const isCur = s.path === activeSessionDir;
                        const title = s.meta?.primary_title || s.label;
                        const sub = s.meta?.time_slot || s.label;
                        return (
                          <button
                            key={s.path}
                            onClick={() => {
                              setActiveSessionDir(s.path);
                              setSwitcherOpen(false);
                            }}
                            className={`relative flex w-full items-center gap-2.5 px-2.5 py-2 text-left transition-colors ${
                              isCur
                                ? "bg-[var(--rl-signal)] text-[var(--rl-signal-ink)]"
                                : "text-[var(--rl-ink)] hover:bg-[var(--rl-surface-soft)]"
                            }`}
                          >
                            <span
                              className={`font-mono-tech text-[10px] font-bold ${
                                isCur ? "opacity-90" : "text-[var(--rl-accent)]"
                              }`}
                            >
                              {String(idx + 1).padStart(2, "0")}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-semibold">{title}</div>
                              {sub !== title && (
                                <div
                                  className={`truncate font-mono-tech text-[10px] ${
                                    isCur ? "opacity-75" : "text-[var(--rl-muted)]"
                                  }`}
                                >
                                  {sub}
                                </div>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {moduleOrder
              .filter((m) => (m === "video" ? hasVideo : true) && (m === "toolbox" ? studyLoopEnabled : true))
              .map((m) => (
                <button
                  key={m}
                  onClick={() => toggleModule(m)}
                  className={`border px-2.5 py-1 text-[11px] font-medium transition-all duration-200 ${
                    visibleModules[m]
                      ? "border-[var(--rl-signal)] bg-[var(--rl-signal)] text-[var(--rl-signal-ink)]"
                      : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)] hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
                  }`}
                >
                  {visibleModules[m] ? "✓ " : "+ "}
                  {metaLabels[m]}
                </button>
              ))}
            <TechTooltip termKey="wb_study_preset">
              <button
                type="button"
                onClick={onApplyStudyPreset}
                className="ml-1 border border-[var(--rl-accent)]/50 bg-[var(--rl-accent-soft)] px-2 py-1 text-[11px] font-semibold text-[var(--rl-accent)] transition-colors hover:bg-[var(--rl-accent)] hover:text-[var(--rl-signal-ink)]"
              >
                看课复习
              </button>
            </TechTooltip>
            <TechTooltip compact label="恢复默认全部模块布局">
              <button
                type="button"
                onClick={onResetLayout}
                className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-1 text-[11px] text-[var(--rl-muted)] transition-colors hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
              >
                重置
              </button>
            </TechTooltip>
            <TechTooltip compact label="开启后，滚动 PPT、笔记或原文中的任一项，另外两项自动跟随对齐">
              <button
                type="button"
                onClick={onToggleSyncScroll}
                className={`ml-1 flex items-center gap-1 border px-2 py-1 text-[11px] font-semibold transition-colors ${
                  syncScroll
                    ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]"
                    : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)] hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
                }`}
              >
                <Link2 className="h-3 w-3" />
                <span>同步滚动</span>
              </button>
            </TechTooltip>
          </div>
        </div>

        {sessionDetail && (
          <div className="flex flex-wrap items-center gap-1.5 font-mono-tech text-xs">
            {sessionDetail.hotwords.length > 0 && (
              <div ref={hotwordsRef} className="relative">
                <TechTooltip termKey="clean_hotwords">
                  <button
                    type="button"
                    onClick={() => {
                      setHotwordsOpen((v) => {
                        const next = !v;
                        if (next) updateHotwordsPosition();
                        return next;
                      });
                    }}
                    className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1.5 text-[11px] text-[var(--rl-ink-2)] transition-colors hover:border-[var(--rl-accent)]"
                  >
                    <Tag className="h-3 w-3 text-[var(--rl-accent)]" />
                    <span>热词 ({sessionDetail.hotwords.length})</span>
                    <ChevronDown
                      className={`h-3 w-3 text-[var(--rl-muted)] transition-transform ${
                        hotwordsOpen ? "rotate-180 text-[var(--rl-accent)]" : ""
                      }`}
                    />
                  </button>
                </TechTooltip>
                {typeof document !== "undefined" &&
                  createPortal(
                    <AnimatePresence>
                      {hotwordsOpen && (
                        <motion.div
                          ref={hotwordsPopoverRef}
                          initial={{ opacity: 0, y: -6 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{ duration: 0.14, ease: SERENE_EASE }}
                          style={{
                            top: hotwordsPos.top,
                            left: hotwordsPos.left,
                            maxHeight: hotwordsPos.maxHeight,
                            width: Math.min(320, window.innerWidth - 24),
                          }}
                          className="fixed z-50 overflow-y-auto border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] p-3 shadow-[0_16px_40px_var(--rl-shadow)] backdrop-blur-md"
                        >
                          <div className="mb-2 text-[10px] font-semibold tracking-wider text-[var(--rl-accent)]">
                            本课提炼核心术语 ({sessionDetail.hotwords.length})
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {sessionDetail.hotwords.slice(0, 24).map((w, i) => (
                              <span
                                key={i}
                                className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-0.5 text-[11px] text-[var(--rl-ink-2)]"
                              >
                                {w}
                              </span>
                            ))}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>,
                    document.body
                  )}
              </div>
            )}
            <button
              onClick={() =>
                window.yanheDesktop?.openPath(sessionDetail.slides_pdf_path ?? sessionDetail.slides_dir)
              }
              className="bg-[var(--rl-signal)] px-3.5 py-1.5 font-semibold text-[var(--rl-signal-ink)] transition-colors hover:bg-[var(--rl-accent)]"
            >
              打开课件 (PDF)
            </button>

            <div ref={exportRef} className="relative">
              <TechTooltip termKey="wb_export_bundle">
                <button
                  type="button"
                  onClick={() => setExportOpen((v) => !v)}
                  className="flex items-center gap-1.5 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-1.5 text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)]"
                >
                  <Download className="h-3.5 w-3.5 text-[var(--rl-accent)]" />
                  <span>{handoutBusy ? "排版中..." : "导出讲义"}</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-[var(--rl-muted)] transition-transform duration-200 ${
                      exportOpen ? "rotate-180 text-[var(--rl-accent)]" : ""
                    }`}
                  />
                </button>
              </TechTooltip>

              <AnimatePresence>
                {exportOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16, ease: SERENE_EASE }}
                    className="absolute right-0 top-9 z-40 w-48 border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] p-1.5 shadow-[0_16px_40px_var(--rl-shadow)] backdrop-blur-md"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onExport("pptx");
                        setExportOpen(false);
                      }}
                      className="flex w-full items-center gap-2 px-2.5 py-2 text-left text-xs text-[var(--rl-ink)] transition-colors hover:bg-[var(--rl-surface-soft)]"
                    >
                      <Download className="h-3.5 w-3.5 text-[var(--rl-muted)]" /> 导出 PPTX 课件
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onExport("pdf");
                        setExportOpen(false);
                      }}
                      className="flex w-full items-center gap-2 px-2.5 py-2 text-left text-xs text-[var(--rl-ink)] transition-colors hover:bg-[var(--rl-surface-soft)]"
                    >
                      <Download className="h-3.5 w-3.5 text-[var(--rl-muted)]" /> 导出 PDF 讲义
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onExport("docx");
                        setExportOpen(false);
                      }}
                      className="flex w-full items-center gap-2 px-2.5 py-2 text-left text-xs text-[var(--rl-ink)] transition-colors hover:bg-[var(--rl-surface-soft)]"
                    >
                      <FileText className="h-3.5 w-3.5 text-[var(--rl-muted)]" /> 导出 Word (DOCX)
                    </button>
                    <div className="my-1 border-t border-[var(--rl-line)]" />
                    <TechTooltip termKey="ink_save_handout">
                      <button
                        type="button"
                        onClick={() => {
                          onExportHandout();
                          setExportOpen(false);
                        }}
                        disabled={handoutBusy}
                        className="flex w-full items-center gap-2 px-2.5 py-2 text-left text-xs text-[var(--rl-accent)] transition-colors hover:bg-[var(--rl-surface-soft)] disabled:opacity-50"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>{handoutBusy ? "排版中..." : "2×2 省墨讲义 PDF"}</span>
                      </button>
                    </TechTooltip>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <TechTooltip termKey="detached_window">
              <button
                onClick={() => (window.yanheDesktop as any)?.openDetachedWindow?.()}
                className="flex items-center gap-1.5 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1.5 text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)]"
              >
                <ExternalLink className="h-3.5 w-3.5 text-[var(--rl-accent)]" />
                <span>独立窗口</span>
              </button>
            </TechTooltip>
          </div>
        )}
      </div>
    </>
  );
};
