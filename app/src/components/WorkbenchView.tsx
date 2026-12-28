import React, { Suspense, lazy, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Group, Panel, Separator, type Layout } from "react-resizable-panels";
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
    steps?: Array<{ image: string; start_sec: number; end_sec: number; label?: string }>;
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
  notes_compact_markdown?: string;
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
const WORKBENCH_SPLITS_KEY = "yanhe_workbench_split_sizes_v1";
const WORKBENCH_SYNC_SCROLL_KEY = "yanhe_workbench_sync_scroll";
const TOP_ROW_MODULES = new Set<ModuleId>(["slides", "editor", "video"]);
const DEFAULT_MODULE_ORDER: ModuleId[] = ["slides", "editor", "video", "transcript", "ai", "toolbox"];
const DEFAULT_VISIBLE_MODULES: Record<ModuleId, boolean> = {
  slides: true,
  ai: true,
  editor: true,
  transcript: true,
  video: true,
  toolbox: true,
};
function loadSavedSplitLayouts(): Record<string, Layout> {
  try {
    const raw = localStorage.getItem(WORKBENCH_SPLITS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, Layout>) : {};
  } catch {
    return {};
  }
}

function getValidDefaultLayout(
  saved: Record<string, Layout>,
  layoutKey: string,
  panelIds: string[]
): Layout | undefined {
  const lay = saved[layoutKey];
  if (!lay || typeof lay !== "object") return undefined;
  const keys = Object.keys(lay);
  if (keys.length !== panelIds.length) return undefined;
  if (!panelIds.every((id) => typeof lay[id] === "number" && Number.isFinite(lay[id]))) {
    return undefined;
  }
  return lay;
}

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

  const handleClaimScrollOwner = (source: "slides" | "editor" | "transcript") => {
    scrollOwnerRef.current = { source, until: Date.now() + 540 };
  };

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
    scrollOwnerRef.current = { source, until: now + 540 };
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
  const [splitLayouts, setSplitLayouts] = useState<Record<string, Layout>>(() => loadSavedSplitLayouts());
  const [splitResetTick, setSplitResetTick] = useState(0);

  useEffect(() => {
    try {
      localStorage.setItem(
        WORKBENCH_LAYOUT_KEY,
        JSON.stringify({ order: moduleOrder, visible: visibleModules })
      );
    } catch {
      // ignore storage quota errors
    }
  }, [moduleOrder, visibleModules]);

  const persistSplitLayout = (groupKey: string, layout: Layout) => {
    setSplitLayouts((prev) => {
      const next = { ...prev, [groupKey]: layout };
      try {
        localStorage.setItem(WORKBENCH_SPLITS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };

  const resetSplitGroup = (groupKey: string) => {
    setSplitLayouts((prev) => {
      const next = { ...prev };
      delete next[groupKey];
      try {
        localStorage.setItem(WORKBENCH_SPLITS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
    setSplitResetTick((t) => t + 1);
  };

  const applyStudyPreset = () => {
    setModuleOrder(STUDY_PRESET_ORDER);
    setVisibleModules(STUDY_PRESET_VISIBLE);
    setNoteExpanded(false);
  };

  const resetDefaultLayout = () => {
    setModuleOrder(DEFAULT_MODULE_ORDER);
    setVisibleModules(DEFAULT_VISIBLE_MODULES);
    setNoteExpanded(false);
    setSplitLayouts({});
    setSplitResetTick((t) => t + 1);
    try {
      localStorage.removeItem(WORKBENCH_SPLITS_KEY);
    } catch {
      // ignore storage quota errors
    }
  };

  const isPluginOn = (id: string) => {
    const p = plugins.find((x) => x.id === id);
    return p ? Boolean(p.enabled) : true;
  };

  const hasVideo = Boolean(sessionDetail?.video_path);

  const toggleModule = (id: ModuleId) =>
    setVisibleModules((prev) => ({ ...prev, [id]: !prev[id] }));

  const swapModule = (id: ModuleId, dir: -1 | 1) => {
    const sameRow = (m: ModuleId) => TOP_ROW_MODULES.has(m) === TOP_ROW_MODULES.has(id);
    setModuleOrder((prev) => {
      const activeList = prev.filter(
        (m) =>
          sameRow(m) &&
          (m === "video" ? hasVideo : true) &&
          (m === "toolbox" ? isPluginOn("study-loop") : true) &&
          visibleModules[m]
      );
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
        <TechTooltip compact label="同排后移交换位置">
          <button
            onClick={() => swapModule(id, 1)}
            className="flex h-6 w-6 items-center justify-center border border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)] transition-colors hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
          >
            <ArrowRight className="h-3 w-3" />
          </button>
        </TechTooltip>
      </div>
    </div>
  );

  const renderPanelContent = (modId: ModuleId) => {
    if (!sessionDetail) return null;
    if (modId === "slides") {
      return (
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
          onClaimScrollOwner={handleClaimScrollOwner}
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
      );
    }
    if (modId === "ai") {
      return (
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
      );
    }
    if (modId === "editor") {
      return (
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
          onClaimScrollOwner={handleClaimScrollOwner}
          seekTo={onJumpToTime}
          seekToSlide={onJumpToSlide}
          onSaveNotes={onSaveNotes}
          onOpenSketch={() => setSketchOpen(true)}
          renderHeader={(extra) => renderModuleHeader("editor", "笔记工作区 // NOTES", extra)}
        />
      );
    }
    if (modId === "transcript") {
      return (
        <TranscriptPanel
          sessionKey={activeSessionDir ?? undefined}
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
          onClaimScrollOwner={handleClaimScrollOwner}
          seekTo={onJumpToTime}
          onReproofTranscript={onReproofTranscript}
          onExportSrt={() => onExport("srt")}
          renderHeader={(extra) => renderModuleHeader("transcript", "互动逐字稿", extra)}
        />
      );
    }
    if (modId === "video" && hasVideo) {
      return (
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
      );
    }
    if (modId === "toolbox") {
      return (
        <RhinePanelFrame className="flex h-full min-h-0 flex-col p-4">
          {renderModuleHeader("toolbox", "复习闭环 (Quiz / Anki / 番茄钟 / 错题本)")}
          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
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
          </div>
        </RhinePanelFrame>
      );
    }
    return null;
  };

  const renderHorizontalRow = (rowKey: string, ids: ModuleId[]) => {
    const groupKey = `${rowKey}:${ids.join(",")}`;
    const saved = getValidDefaultLayout(splitLayouts, groupKey, ids);
    return (
      <Group
        key={`${groupKey}:${splitResetTick}`}
        orientation="horizontal"
        className="h-full w-full min-h-0 min-w-0"
        disableCursor={isPluginOn("rhine-fx")}
        defaultLayout={saved}
        onLayoutChanged={(layout, meta) => {
          if (meta.isUserInteraction) {
            persistSplitLayout(groupKey, meta.requestedLayout ?? layout);
          }
        }}
      >
        {ids.map((modId, idx) => {
          const defaultPct =
            ids.length === 1
              ? "100%"
              : ids.length === 2
                ? idx === 0
                  ? "45%"
                  : "55%"
                : `${Math.floor(100 / ids.length)}%`;
          return (
            <React.Fragment key={modId}>
              <Panel id={modId} defaultSize={defaultPct} minSize="16%" className="min-h-0 min-w-0">
                <div className="h-full w-full min-h-0 min-w-0 overflow-hidden">
                  {renderPanelContent(modId)}
                </div>
              </Panel>
              {idx < ids.length - 1 && (
                <Separator
                  data-cursor="resize-col"
                  onDoubleClick={() => resetSplitGroup(groupKey)}
                  title="拖动调整宽度 · 双击复位"
                  className="group relative flex w-2.5 shrink-0 cursor-col-resize items-center justify-center bg-transparent focus:outline-none"
                >
                  <div className="h-full w-[2px] origin-center scale-y-[0.12] bg-[var(--rl-line-strong)] opacity-75 transition-[transform,background-color,opacity] duration-150 group-hover:scale-y-100 group-hover:bg-[var(--rl-accent)] group-hover:opacity-100 group-data-[separator=active]:scale-y-100 group-data-[separator=active]:bg-[var(--rl-accent)] group-data-[separator=active]:opacity-100" />
                </Separator>
              )}
            </React.Fragment>
          );
        })}
      </Group>
    );
  };

  const topRowModules = activeOrderedModules.filter((m) => TOP_ROW_MODULES.has(m));
  const bottomRowModules = activeOrderedModules.filter((m) => !TOP_ROW_MODULES.has(m));
  const vertKey = `vert:${topRowModules.length > 0 ? "top" : ""}:${bottomRowModules.length > 0 ? "bot" : ""}`;
  const vertIds = [
    ...(topRowModules.length > 0 ? ["row-top"] : []),
    ...(bottomRowModules.length > 0 ? ["row-bottom"] : []),
  ];
  const savedVertLayout = getValidDefaultLayout(splitLayouts, vertKey, vertIds);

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
        <div className="flex flex-wrap items-center justify-between gap-3 border border-[var(--rl-info-line)] bg-[var(--rl-info-soft)] px-4 py-2.5 text-xs">
          <div className="space-y-0.5">
            <TechTooltip termKey="session_pause_resume">
              <div className="font-mono-tech text-[11px] font-bold text-[var(--rl-info)]">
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
              className="shrink-0 border border-[var(--rl-info)] bg-[var(--rl-info)] px-3.5 py-1.5 font-mono-tech text-[11px] font-bold text-[var(--rl-signal-ink)] transition-opacity hover:opacity-90"
            >
              继续处理
            </button>
          )}
        </div>
      )}

      {sessionDetail && Boolean(activeSessObj?.skipped_empty || activeSessObj?.meta?.skipped_empty) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-[var(--rl-warn-line)] bg-[var(--rl-warn-soft)] px-4 py-2.5 text-xs">
          <div className="space-y-0.5">
            <div className="font-mono-tech text-[11px] font-bold text-[var(--rl-warn)]">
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
              className="shrink-0 border border-[var(--rl-warn)] bg-[var(--rl-warn)] px-3.5 py-1.5 font-mono-tech text-[11px] font-bold text-[var(--rl-signal-ink)] transition-opacity hover:opacity-90"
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
      ) : noteExpanded ? (
        <div className="min-h-0 flex-1 overflow-hidden">{renderPanelContent("editor")}</div>
      ) : activeOrderedModules.length === 0 ? (
        <RhinePanelFrame className="p-12 text-center text-sm text-[var(--rl-muted)]">
          当前已隐藏所有面板，请点击顶部开关重新启用。
        </RhinePanelFrame>
      ) : (
        <div className="min-h-0 flex-1 overflow-hidden">
          <Group
            key={`${vertKey}:${splitResetTick}`}
            orientation="vertical"
            className="h-full w-full min-h-0"
            disableCursor={isPluginOn("rhine-fx")}
            defaultLayout={savedVertLayout}
            onLayoutChanged={(layout, meta) => {
              if (meta.isUserInteraction) {
                persistSplitLayout(vertKey, meta.requestedLayout ?? layout);
              }
            }}
          >
            {topRowModules.length > 0 && (
              <Panel
                id="row-top"
                defaultSize={bottomRowModules.length > 0 ? "62%" : "100%"}
                minSize="22%"
                className="min-h-0"
              >
                {renderHorizontalRow("top", topRowModules)}
              </Panel>
            )}
            {topRowModules.length > 0 && bottomRowModules.length > 0 && (
              <Separator
                data-cursor="resize-row"
                onDoubleClick={() => resetSplitGroup(vertKey)}
                title="拖动调整上下高度 · 双击复位"
                className="group relative flex h-2.5 shrink-0 cursor-row-resize items-center justify-center bg-transparent focus:outline-none"
              >
                <div className="h-[2px] w-full origin-center scale-x-[0.1] bg-[var(--rl-line-strong)] opacity-75 transition-[transform,background-color,opacity] duration-150 group-hover:scale-x-100 group-hover:bg-[var(--rl-accent)] group-hover:opacity-100 group-data-[separator=active]:scale-x-100 group-data-[separator=active]:bg-[var(--rl-accent)] group-data-[separator=active]:opacity-100" />
              </Separator>
            )}
            {bottomRowModules.length > 0 && (
              <Panel
                id="row-bottom"
                defaultSize={topRowModules.length > 0 ? "38%" : "100%"}
                minSize="18%"
                className="min-h-0"
              >
                {renderHorizontalRow("bot", bottomRowModules)}
              </Panel>
            )}
          </Group>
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
