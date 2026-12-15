import React, { Suspense, lazy, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { RhinePanelFrame } from "./RhineDecorations";
import { TechTooltip } from "./TechTooltip";
import { StudyToolboxPanel } from "./StudyToolboxPanel";
import { WorkbenchToolbar, type ModuleId } from "./workbench/WorkbenchToolbar";

const SketchPadModal = lazy(() =>
  import("./SketchPadModal").then((m) => ({ default: m.SketchPadModal }))
);
import { SlidePreviewPanel } from "./workbench/SlidePreviewPanel";
import { AskAiPanel } from "./workbench/AskAiPanel";
import { NoteEditorPanel } from "./workbench/NoteEditorPanel";
import { TranscriptPanel } from "./workbench/TranscriptPanel";
import { VideoPlayerPanel } from "./workbench/VideoPlayerPanel";

export interface SessionDetail {
  session_dir: string;
  slides_dir: string;
  slides_pdf_path: string | null;
  video_path: string | null;
  slides: Array<{
    slide_id: string;
    image: string;
    ocr_text: string;
    segments: Array<{ start_sec: number; end_sec: number }>;
  }>;
  video_clips?: Array<{
    clip_id: string;
    file: string;
    start_sec: number;
    end_sec: number;
    duration_sec: number;
    after_slide_id?: string | null;
  }>;
  non_ppt_filtered: number;
  revisit_merged: number;
  hotwords: string[];
  transcript_preview: string[];
  transcript_segments: Array<{ start?: number; start_sec?: number; end?: number; text: string; para?: number }>;
  notes_markdown: string;
}

export interface ScrollSyncTarget {
  source: "slides" | "editor" | "transcript";
  timeSec: number;
  slideIndex: number | null;
  ratio: number;
  seq: number;
}

type SizeScale = "S" | "M" | "L"; // Bounded sizes: 4 / 6 / 8 cols on 12-col grid

const WORKBENCH_LAYOUT_KEY = "yanhe_workbench_layout_v2";
const WORKBENCH_SYNC_SCROLL_KEY = "yanhe_workbench_sync_scroll";
const DEFAULT_MODULE_ORDER: ModuleId[] = ["slides", "editor", "transcript", "ai", "video", "toolbox"];
const DEFAULT_VISIBLE_MODULES: Record<ModuleId, boolean> = {
  slides: true,
  ai: true,
  editor: true,
  transcript: true,
  video: true,
  toolbox: true,
};
const DEFAULT_MODULE_SIZES: Record<ModuleId, SizeScale> = {
  slides: "M",
  editor: "M",
  transcript: "L",
  ai: "S",
  video: "S",
  toolbox: "L",
};

const STUDY_PRESET_ORDER: ModuleId[] = ["slides", "editor", "transcript", "ai", "video", "toolbox"];
const STUDY_PRESET_VISIBLE: Record<ModuleId, boolean> = {
  slides: true,
  editor: true,
  transcript: true,
  ai: false,
  video: false,
  toolbox: false,
};
const STUDY_PRESET_SIZES: Record<ModuleId, SizeScale> = {
  slides: "M",
  editor: "M",
  transcript: "L",
  ai: "S",
  video: "S",
  toolbox: "L",
};

function loadSavedWorkbenchLayout(): {
  order: ModuleId[];
  visible: Record<ModuleId, boolean>;
  sizes: Record<ModuleId, SizeScale>;
} {
  try {
    const raw = localStorage.getItem(WORKBENCH_LAYOUT_KEY);
    if (!raw) {
      return {
        order: DEFAULT_MODULE_ORDER,
        visible: DEFAULT_VISIBLE_MODULES,
        sizes: DEFAULT_MODULE_SIZES,
      };
    }
    const parsed = JSON.parse(raw);
    const validSet = new Set<ModuleId>(DEFAULT_MODULE_ORDER);
    const rawOrder: ModuleId[] = Array.isArray(parsed?.order)
      ? parsed.order.filter((id: unknown): id is ModuleId => typeof id === "string" && validSet.has(id as ModuleId))
      : [];
    const order = [...rawOrder, ...DEFAULT_MODULE_ORDER.filter((id) => !rawOrder.includes(id))];

    const visible = { ...DEFAULT_VISIBLE_MODULES };
    if (parsed?.visible && typeof parsed.visible === "object") {
      for (const id of DEFAULT_MODULE_ORDER) {
        if (typeof parsed.visible[id] === "boolean") {
          visible[id] = parsed.visible[id];
        }
      }
    }

    const sizes = { ...DEFAULT_MODULE_SIZES };
    if (parsed?.sizes && typeof parsed.sizes === "object") {
      for (const id of DEFAULT_MODULE_ORDER) {
        const s = parsed.sizes[id];
        if (s === "S" || s === "M" || s === "L") {
          sizes[id] = s;
        }
      }
    }
    return { order, visible, sizes };
  } catch {
    return {
      order: DEFAULT_MODULE_ORDER,
      visible: DEFAULT_VISIBLE_MODULES,
      sizes: DEFAULT_MODULE_SIZES,
    };
  }
}

interface WorkbenchViewProps {
  engineUrl: string;
  courses: any[];
  plugins?: any[];
  activeSessionDir: string | null;
  setActiveSessionDir: (dir: string) => void;
  sessionDetail: SessionDetail | null;
  notesDraft: string;
  setNotesDraft: React.Dispatch<React.SetStateAction<string>>;
  aiAnswer: { answer: string; citations: any[] } | null;
  askingAi: boolean;
  linkedTimeSec: number;
  linkedSlideIndex: number | null;
  syncPulse: number;
  onJumpToTime: (sec: number) => void;
  onJumpToSlide: (slideIndexOrId: number | string) => void;
  mistakes: any[];
  pomoStats: { total_minutes: number; sessions_count: number };
  packResult: any;
  costInfo: any;
  onExport: (fmt: "pdf" | "pptx" | "docx" | "md" | "txt" | "srt") => void;
  onExportHandout: () => Promise<void>;
  onResumeSession?: (
    sessionDir: string,
    label: string,
    options?: { forceRun?: boolean; mode?: "full" | "notes_only" }
  ) => void;
  onSaveNotes: () => Promise<void>;
  onCaptureSlide: (timestampSec: number) => Promise<void>;
  onReorderSlides: (orderedIds: string[]) => Promise<void>;
  onDeleteSlide: (slideId: string) => Promise<void>;
  onEnhanceSlide: (slideId: string) => Promise<boolean>;
  onImportSlides?: (filePath: string, mode: "replace" | "append") => Promise<boolean>;
  onMergeSlides: (slideIdA: string, slideIdB: string) => Promise<boolean>;
  onAskAi: (
    question: string,
    selectedText: string,
    target?: { slideId?: string; imageDataUrl?: string; timeSec?: number }
  ) => Promise<void>;
  onReproofTranscript: () => Promise<void>;
  onGenerateStudyPack: () => Promise<void>;
  onRefineNotes: () => Promise<void>;
  onExportEcosystem: (target: "obsidian" | "notion" | "yuque") => Promise<void>;
  onLogPomodoro: (minutes: number, courseName: string) => Promise<void>;
  onAddMistake: (courseName: string, question: string, analysis: string) => Promise<boolean>;
  onDeleteMistake: (id: string) => Promise<void>;
}

export const WorkbenchView: React.FC<WorkbenchViewProps> = ({
  engineUrl,
  courses,
  plugins = [],
  activeSessionDir,
  setActiveSessionDir,
  sessionDetail,
  notesDraft,
  setNotesDraft,
  aiAnswer,
  askingAi,
  linkedTimeSec,
  linkedSlideIndex,
  syncPulse,
  onJumpToTime,
  onJumpToSlide,
  mistakes,
  pomoStats,
  packResult,
  costInfo,
  onExport,
  onExportHandout,
  onResumeSession,
  onSaveNotes,
  onCaptureSlide,
  onReorderSlides,
  onDeleteSlide,
  onEnhanceSlide,
  onImportSlides,
  onMergeSlides,
  onAskAi,
  onReproofTranscript,
  onGenerateStudyPack,
  onRefineNotes,
  onExportEcosystem,
  onLogPomodoro,
  onAddMistake,
  onDeleteMistake,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [handoutBusy, setHandoutBusy] = useState(false);
  const [sketchOpen, setSketchOpen] = useState(false);
  const [noteExpanded, setNoteExpanded] = useState(false);
  const [syncScroll, setSyncScroll] = useState<boolean>(() => {
    try {
      return localStorage.getItem(WORKBENCH_SYNC_SCROLL_KEY) === "true";
    } catch {
      return false;
    }
  });
  const [scrollSyncTarget, setScrollSyncTarget] = useState<ScrollSyncTarget | null>(null);
  const scrollSeqRef = useRef(0);
  const scrollOwnerRef = useRef<{ source: "slides" | "editor" | "transcript"; until: number } | null>(null);
  const [aiTarget, setAiTarget] = useState<{
    slideId?: string;
    slideLabel?: string;
    imageDataUrl?: string;
    timeSec?: number;
  } | null>(null);

  useEffect(() => {
    setAiTarget(null);
    setScrollSyncTarget(null);
  }, [sessionDetail?.session_dir]);

  useEffect(() => {
    try {
      localStorage.setItem(WORKBENCH_SYNC_SCROLL_KEY, String(syncScroll));
    } catch {
      // ignore storage errors
    }
  }, [syncScroll]);

  const totalDurationSec = React.useMemo(() => {
    let maxSec = 0;
    for (const sl of sessionDetail?.slides ?? []) {
      for (const seg of sl.segments ?? []) {
        if (seg.end_sec > maxSec) maxSec = seg.end_sec;
      }
    }
    for (const seg of sessionDetail?.transcript_segments ?? []) {
      const en = Number(seg.end ?? seg.start ?? seg.start_sec ?? 0);
      if (en > maxSec) maxSec = en;
    }
    return maxSec;
  }, [sessionDetail]);

  const handlePanelScrollSync = (
    source: "slides" | "editor" | "transcript",
    timeSec: number,
    slideIndex: number | null,
    ratio: number
  ) => {
    if (!syncScroll) return;
    const now = Date.now();
    const owner = scrollOwnerRef.current;
    if (owner && owner.source !== source && now < owner.until) {
      return;
    }
    scrollOwnerRef.current = { source, until: now + 1400 };
    scrollSeqRef.current += 1;
    setScrollSyncTarget({
      source,
      timeSec: Math.max(0, timeSec),
      slideIndex,
      ratio: Math.min(1, Math.max(0, ratio)),
      seq: scrollSeqRef.current,
    });
  };

  const handleExportHandoutClick = async () => {
    setHandoutBusy(true);
    try {
      await onExportHandout();
    } finally {
      setHandoutBusy(false);
    }
  };

  const activeCourse =
    courses.find((c: any) => (c.sessions ?? []).some((s: any) => s.path === activeSessionDir)) ??
    courses[0];
  const courseSessions: any[] = activeCourse?.sessions ?? [];
  const activeSessIndex = courseSessions.findIndex((s: any) => s.path === activeSessionDir);
  const activeSessObj = activeSessIndex >= 0 ? courseSessions[activeSessIndex] : courseSessions[0];

  const [initialLayout] = useState(() => loadSavedWorkbenchLayout());
  const [moduleOrder, setModuleOrder] = useState<ModuleId[]>(initialLayout.order);
  const [visibleModules, setVisibleModules] = useState<Record<ModuleId, boolean>>(initialLayout.visible);
  const [moduleSizes, setModuleSizes] = useState<Record<ModuleId, SizeScale>>(initialLayout.sizes);

  useEffect(() => {
    try {
      localStorage.setItem(
        WORKBENCH_LAYOUT_KEY,
        JSON.stringify({ order: moduleOrder, visible: visibleModules, sizes: moduleSizes })
      );
    } catch {
      // ignore storage quota errors
    }
  }, [moduleOrder, visibleModules, moduleSizes]);

  const applyStudyPreset = () => {
    setModuleOrder(STUDY_PRESET_ORDER);
    setVisibleModules(STUDY_PRESET_VISIBLE);
    setModuleSizes(STUDY_PRESET_SIZES);
  };

  const resetDefaultLayout = () => {
    setModuleOrder(DEFAULT_MODULE_ORDER);
    setVisibleModules(DEFAULT_VISIBLE_MODULES);
    setModuleSizes(DEFAULT_MODULE_SIZES);
  };

  const isPluginOn = (id: string) => {
    const p = plugins.find((x) => x.id === id);
    return p ? Boolean(p.enabled) : true;
  };

  const hasVideo = Boolean(sessionDetail?.video_path);

  const toggleModule = (id: ModuleId) =>
    setVisibleModules((prev) => ({ ...prev, [id]: !prev[id] }));

  const cycleSize = (id: ModuleId) => {
    const order: SizeScale[] = ["S", "M", "L"];
    setModuleSizes((prev) => {
      const next = order[(order.indexOf(prev[id]) + 1) % order.length];
      return { ...prev, [id]: next };
    });
  };

  const swapModule = (id: ModuleId, dir: -1 | 1) => {
    setModuleOrder((prev) => {
      const activeList = prev.filter((m) => (m === "video" ? hasVideo : true) && visibleModules[m]);
      const posInActive = activeList.indexOf(id);
      const targetPos = posInActive + dir;
      if (posInActive < 0 || targetPos < 0 || targetPos >= activeList.length) return prev;
      const swapWith = activeList[targetPos];
      const next = [...prev];
      const i1 = next.indexOf(id);
      const i2 = next.indexOf(swapWith);
      [next[i1], next[i2]] = [next[i2], next[i1]];
      return next;
    });
  };

  const spanClass = (id: ModuleId) => {
    if (id === "editor" && noteExpanded) return "col-span-12";
    const sz = moduleSizes[id];
    if (sz === "L") return "col-span-12 lg:col-span-8";
    if (sz === "M") return "col-span-12 lg:col-span-6";
    return "col-span-12 lg:col-span-4";
  };

  useEffect(() => {
    if (syncPulse <= 0) return;
    setCurrentTime(linkedTimeSec);
    if (videoRef.current) {
      videoRef.current.currentTime = Math.max(0, linkedTimeSec);
      videoRef.current.play().catch(() => {});
    }
  }, [syncPulse, linkedTimeSec]);

  const metaLabels: Record<ModuleId, string> = {
    slides: "PPT 预览",
    ai: "问 AI",
    editor: "笔记编辑",
    transcript: "互动逐字稿",
    video: "视频播放",
    toolbox: "复习闭环",
  };

  const activeOrderedModules = moduleOrder.filter(
    (m) =>
      (m === "video" ? hasVideo : true) &&
      (m === "toolbox" ? isPluginOn("study-loop") : true) &&
      visibleModules[m]
  );

  const renderModuleHeader = (id: ModuleId, title: string, extra?: React.ReactNode) => (
    <div className="group/hdr mb-3 flex items-center justify-between border-b border-[var(--rl-line)] pb-2">
      <span className="flex items-center gap-2 font-mono-tech text-xs font-semibold tracking-wide text-[var(--rl-ink)]">
        <span className="rhine-breathe h-1.5 w-1.5 bg-[var(--rl-accent)] transition-transform duration-200 group-hover/hdr:scale-125" />
        <span>{title}</span>
      </span>
      <div className="flex items-center gap-1.5">
        {extra}
        <TechTooltip compact label="前移交换位置">
          <button
            onClick={() => swapModule(id, -1)}
            className="flex h-6 w-6 items-center justify-center border border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)] transition-colors hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
          >
            <ArrowLeft className="h-3 w-3" />
          </button>
        </TechTooltip>
        <TechTooltip compact label="后移交换位置">
          <button
            onClick={() => swapModule(id, 1)}
            className="flex h-6 w-6 items-center justify-center border border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)] transition-colors hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
          >
            <ArrowRight className="h-3 w-3" />
          </button>
        </TechTooltip>
        <TechTooltip termKey="wb_layout_controls">
          <button
            onClick={() => cycleSize(id)}
            className="flex h-6 min-w-[26px] items-center justify-center border border-[var(--rl-line)] bg-[var(--rl-field)] px-1.5 font-mono-tech text-[10px] font-medium text-[var(--rl-muted)] transition-colors hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)]"
          >
            {moduleSizes[id]}
          </button>
        </TechTooltip>
      </div>
    </div>
  );

  return (
    <div className="flex h-full flex-col gap-3">
      <WorkbenchToolbar
        engineUrl={engineUrl}
        onJumpToTime={onJumpToTime}
        onJumpToSlide={onJumpToSlide}
        notesDraft={notesDraft}
        courses={courses}
        activeCourse={activeCourse}
        courseSessions={courseSessions}
        activeSessionDir={activeSessionDir}
        activeSessIndex={activeSessIndex}
        activeSessObj={activeSessObj}
        setActiveSessionDir={setActiveSessionDir}
        moduleOrder={moduleOrder}
        visibleModules={visibleModules}
        toggleModule={toggleModule}
        metaLabels={metaLabels}
        hasVideo={hasVideo}
        studyLoopEnabled={isPluginOn("study-loop")}
        sessionDetail={sessionDetail}
        onExport={onExport}
        onExportHandout={handleExportHandoutClick}
        onResumeSession={onResumeSession}
        handoutBusy={handoutBusy}
        onApplyStudyPreset={applyStudyPreset}
        onResetLayout={resetDefaultLayout}
        syncScroll={syncScroll}
        onToggleSyncScroll={() => setSyncScroll((v) => !v)}
      />

      {sessionDetail && Boolean(activeSessObj?.interrupted || activeSessObj?.meta?.status === "interrupted") && (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-sky-500/60 bg-sky-500/10 px-4 py-2.5 text-xs">
          <div className="space-y-0.5">
            <TechTooltip termKey="session_pause_resume">
              <div className="font-mono-tech text-[11px] font-bold text-sky-500">
                PAUSE // 断点可续跑
              </div>
            </TechTooltip>
            <div className="text-[var(--rl-ink)]">
              该课次上次处理中途终止，已保留视频与识别断点，点击即可从断点继续完成。
            </div>
          </div>
          {onResumeSession && (
            <button
              type="button"
              onClick={() =>
                onResumeSession(
                  sessionDetail.session_dir,
                  activeSessObj?.meta?.primary_title || activeSessObj?.label || "当前课次",
                  { mode: "full" }
                )
              }
              className="shrink-0 border border-sky-500 bg-sky-500 px-3.5 py-1.5 font-mono-tech text-[11px] font-bold text-black transition-opacity hover:opacity-90"
            >
              继续处理
            </button>
          )}
        </div>
      )}

      {sessionDetail && Boolean(activeSessObj?.skipped_empty || activeSessObj?.meta?.skipped_empty) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-amber-500/60 bg-amber-500/10 px-4 py-2.5 text-xs">
          <div className="space-y-0.5">
            <div className="font-mono-tech text-[11px] font-bold text-amber-500">
              SIGNAL // 空课已拦截
            </div>
            <div className="text-[var(--rl-ink)]">
              未捕获有效课件与人声信号，已中止算力消耗并保留档案槽位。
            </div>
          </div>
          {onResumeSession && (
            <button
              type="button"
              onClick={() =>
                onResumeSession(
                  sessionDetail.session_dir,
                  activeSessObj?.meta?.primary_title || activeSessObj?.label || "当前课次",
                  { forceRun: true, mode: "full" }
                )
              }
              className="shrink-0 border border-amber-500 bg-amber-500 px-3.5 py-1.5 font-mono-tech text-[11px] font-bold text-black transition-opacity hover:opacity-90"
            >
              强制全量解析
            </button>
          )}
        </div>
      )}

      {!sessionDetail ? (
        <RhinePanelFrame className="p-12 text-center text-sm text-[var(--rl-muted)]">
          请先在“总览控制台”处理一节课程，或在“课程档案”中选择已有课次。
        </RhinePanelFrame>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-12 gap-4 overflow-y-auto pr-1">
          {activeOrderedModules.map((modId) => {
            if (modId === "slides") {
              return (
                <div
                  key="slides"
                  className={spanClass("slides")}
                >
                  <SlidePreviewPanel
                    engineUrl={engineUrl}
                    sessionDetail={sessionDetail}
                    currentTime={currentTime}
                    linkedSlideIndex={linkedSlideIndex}
                    syncPulse={syncPulse}
                    syncScroll={syncScroll}
                    scrollSyncTarget={scrollSyncTarget}
                    totalDurationSec={totalDurationSec}
                    onPanelScrollSync={handlePanelScrollSync}
                    onSelectSlide={onJumpToSlide}
                    onReorderSlides={onReorderSlides}
                    onDeleteSlide={onDeleteSlide}
                    onEnhanceSlide={onEnhanceSlide}
                    onImportSlides={onImportSlides}
                    onMergeSlides={onMergeSlides}
                    onAskSlide={(slideId, slideLabel) => setAiTarget({ slideId, slideLabel })}
                    renderHeader={(extra) =>
                      renderModuleHeader("slides", `PPT 预览 (${sessionDetail.slides.length} 页)`, extra)
                    }
                  />
                </div>
              );
            }

            if (modId === "ai") {
              return (
                <div
                  key="ai"
                  className={spanClass("ai")}
                >
                  <AskAiPanel
                    sessionKey={sessionDetail.session_dir}
                    aiAnswer={aiAnswer}
                    askingAi={askingAi}
                    hasVideo={hasVideo}
                    aiTarget={aiTarget}
                    onClearAiTarget={() => setAiTarget(null)}
                    seekTo={onJumpToTime}
                    onAskAi={onAskAi}
                    renderHeader={(extra) => renderModuleHeader("ai", "问 AI（带时间溯源）", extra)}
                  />
                </div>
              );
            }

            if (modId === "editor") {
              return (
                <div
                  key="editor"
                  className={spanClass("editor")}
                >
                  <NoteEditorPanel
                    sessionKey={sessionDetail.session_dir}
                    notesDraft={notesDraft}
                    setNotesDraft={setNotesDraft}
                    richNotesEnabled={isPluginOn("rich-notes")}
                    expanded={noteExpanded}
                    onToggleExpand={() => setNoteExpanded((v) => !v)}
                    slides={sessionDetail.slides}
                    linkedTimeSec={linkedTimeSec}
                    syncPulse={syncPulse}
                    syncScroll={syncScroll}
                    scrollSyncTarget={scrollSyncTarget}
                    totalDurationSec={totalDurationSec}
                    onPanelScrollSync={handlePanelScrollSync}
                    seekTo={onJumpToTime}
                    seekToSlide={onJumpToSlide}
                    onSaveNotes={onSaveNotes}
                    onOpenSketch={() => setSketchOpen(true)}
                    renderHeader={(extra) => renderModuleHeader("editor", "笔记工作区 // NOTES", extra)}
                  />
                </div>
              );
            }

            if (modId === "transcript") {
              return (
                <div
                  key="transcript"
                  className={spanClass("transcript")}
                >
                  <TranscriptPanel
                    segments={sessionDetail.transcript_segments}
                    slides={sessionDetail.slides}
                    hasVideo={hasVideo}
                    currentTime={currentTime}
                    linkedTimeSec={linkedTimeSec}
                    syncPulse={syncPulse}
                    syncScroll={syncScroll}
                    scrollSyncTarget={scrollSyncTarget}
                    totalDurationSec={totalDurationSec}
                    onPanelScrollSync={handlePanelScrollSync}
                    seekTo={onJumpToTime}
                    onReproofTranscript={onReproofTranscript}
                    onExportSrt={() => onExport("srt")}
                    renderHeader={(extra) => renderModuleHeader("transcript", "互动逐字稿", extra)}
                  />
                </div>
              );
            }

            if (modId === "video" && hasVideo) {
              return (
                <div
                  key="video"
                  className={spanClass("video")}
                >
                  <VideoPlayerPanel
                    engineUrl={engineUrl}
                    videoPath={sessionDetail.video_path!}
                    videoRef={videoRef}
                    transcriptSegments={sessionDetail.transcript_segments}
                    setCurrentTime={setCurrentTime}
                    onCaptureSlide={() => onCaptureSlide(videoRef.current?.currentTime ?? 0)}
                    onAskFrame={(imageDataUrl, timeSec) => setAiTarget({ imageDataUrl, timeSec })}
                    renderHeader={() => renderModuleHeader("video", "视频播放")}
                  />
                </div>
              );
            }

            if (modId === "toolbox") {
              return (
                <div
                  key="toolbox"
                  className={spanClass("toolbox")}
                >
                  <RhinePanelFrame className="flex min-h-[26vh] flex-col p-4">
                    {renderModuleHeader("toolbox", "复习闭环 (Quiz / Anki / 番茄钟 / 错题本)")}
                    <StudyToolboxPanel
                      courseName={activeCourse?.course_name ?? "未分类课程"}
                      mistakes={mistakes}
                      pomoStats={pomoStats}
                      packResult={packResult}
                      costInfo={costInfo}
                      onGenerateStudyPack={onGenerateStudyPack}
                      onRefineNotes={onRefineNotes}
                      onExportEcosystem={onExportEcosystem}
                      onLogPomodoro={onLogPomodoro}
                      onAddMistake={onAddMistake}
                      onDeleteMistake={onDeleteMistake}
                    />
                  </RhinePanelFrame>
                </div>
              );
            }

            return null;
          })}
        </div>
      )}
      {sketchOpen && (
        <Suspense fallback={null}>
          <SketchPadModal
            open={sketchOpen}
            onClose={() => setSketchOpen(false)}
            onInsertImage={(dataUrl) => setNotesDraft((p) => `${p}\n\n![手绘草图](${dataUrl})\n`)}
          />
        </Suspense>
      )}
    </div>
  );
};
