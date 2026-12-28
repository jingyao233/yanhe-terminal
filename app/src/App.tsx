import React, { Suspense, lazy, useEffect, useRef, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import {
  Activity,
  BookOpen,
  BookOpenCheck,
  Calendar,
  Cpu,
  FolderOpen,
  Layers,
  Minus,
  Network,
  Puzzle,
  Settings,
  Square,
  Sun,
  Terminal,
  X,
} from "lucide-react";
import { TechTooltip } from "./components/TechTooltip";
import { RhineCursor } from "./components/RhineCursor";
import { ScheduleView } from "./components/ScheduleView";
import { SettingsView } from "./components/SettingsView";
import { ModulesView } from "./components/ModulesView";
import { CommandPalette, type CommandAction } from "./components/CommandPalette";
import { RhineBootIntro } from "./components/RhineBootIntro";
import { RhineAmbientDecor } from "./components/RhineAmbientDecor";
import { RhineOnboardingModal, shouldShowOnboarding } from "./components/RhineOnboardingModal";
import { RhineModuleSkeleton } from "./components/RhinePageStates";
import { OverviewConsole } from "./components/overview/OverviewConsole";
import { stripReleaseNotesMarkdown } from "./components/settings/ReleaseNotesMarkdown";
import { CourseArchiveView } from "./components/archive/CourseArchiveView";
import { getThemePageTransition } from "./lib/themeMotion";
import { ENGINE_URL, useStudioStore, type ThemeMode, type Tier } from "./store/useStudioStore";
import { THEME_REGISTRY, getNextThemeMode, getThemeMeta } from "./themeRegistry";

export type { ThemeMode };

const WorkbenchView = lazy(() => import("./components/WorkbenchView").then((m) => ({ default: m.WorkbenchView })));
const ExamPrepView = lazy(() => import("./components/ExamPrepView").then((m) => ({ default: m.ExamPrepView })));
const KnowledgeAndSearchModal = lazy(() =>
  import("./components/KnowledgeAndSearchModal").then((m) => ({ default: m.KnowledgeAndSearchModal }))
);

declare global {
  interface Window {
    yanheDesktop?: {
      minimize: () => Promise<void>;
      maximize: () => Promise<void>;
      close: () => Promise<void>;
      pickFile: {
        (filters?: { name: string; extensions: string[] }[], multi?: false): Promise<string | null>;
        (filters: { name: string; extensions: string[] }[] | undefined, multi: true): Promise<string[]>;
      };
      pickDirectory: () => Promise<string | null>;
      openPath: (targetPath: string) => Promise<string>;
      openExternal?: (url: string) => Promise<string>;
      importBitViaCas: () => Promise<{ canceled?: boolean; error?: string; items: any[] }>;
      fetchYanheTokenViaLogin?: () => Promise<{ canceled?: boolean; token?: string; error?: string }>;
      openDetachedWindow?: () => Promise<boolean>;
      getUpdateMode?: () => Promise<{ mode: "source" | "packaged"; version: string }>;
      checkPackagedUpdate?: (
        repo?: string,
        mirrorPrefix?: string
      ) => Promise<{
        ok: boolean;
        local_version: string;
        remote_version?: string;
        has_update: boolean;
        update_kind?: "ui_bundle" | "full_installer" | "none";
        bundle_size_mb?: number;
        release_notes?: string;
        current_release_notes?: string;
        message: string;
      }>;
      downloadPackagedUpdate?: (mirrorPrefix?: string) => Promise<{ ok: boolean; message?: string }>;
      installPackagedUpdate?: () => Promise<boolean>;
      relaunchApp?: () => Promise<boolean>;
      onUpdateEvent?: (listener: (payload: any) => void) => () => void;
      downloadGpuPack?: (
        repo?: string,
        mirrorPrefix?: string
      ) => Promise<{ ok: boolean; path?: string; size_mb?: number; sha256?: string; message?: string }>;
      onGpuProgress?: (listener: (payload: any) => void) => () => void;
      engineUrl: string;
      wsUrl: string;
    };
  }
}

export default function App() {
  const store = useStudioStore();
  const [nowStr, setNowStr] = useState<string>(() =>
    new Date().toLocaleTimeString("zh-CN", { hour12: false, hour: "2-digit", minute: "2-digit" })
  );
  const [cmdOpen, setCmdOpen] = useState(false);
  const [kgOpen, setKgOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState<boolean>(false);
  const [settingsTabJump, setSettingsTabJump] = useState<{ tab: "credentials" | "hardware" | "appearance" | "update"; seq: number } | null>(null);
  const openUpdateSettings = () => {
    setSettingsTabJump((prev) => ({ tab: "update", seq: (prev?.seq ?? 0) + 1 }));
    store.setTier("settings");
  };
  const [archiveViewMode, setArchiveViewModeState] = useState<"cabinet" | "grid">(() => {
    try {
      const saved = localStorage.getItem("yanhe_archive_view_mode");
      return saved === "cabinet" || saved === "grid" ? saved : "grid";
    } catch {
      return "grid";
    }
  });
  const setArchiveViewMode = (mode: "cabinet" | "grid") => {
    setArchiveViewModeState(mode);
    try {
      localStorage.setItem("yanhe_archive_view_mode", mode);
    } catch {
      // ignore storage errors
    }
  };
  const mainRef = useRef<HTMLElement | null>(null);
  const workbenchHostRef = useRef<HTMLDivElement | null>(null);
  const [visitedTiers, setVisitedTiers] = useState<Partial<Record<Tier, boolean>>>(() => ({
    [store.tier]: true,
  }));

  const kgEnabled = store.isPluginEnabled("knowledge-graph");
  const cabinet3dEnabled = store.isPluginEnabled("3d-cabinet");
  const rhineFxEnabled = store.isPluginEnabled("rhine-fx");
  const pageMotion = getThemePageTransition(store.theme, rhineFxEnabled && store.motionDecor);

  const preloadTier = (tier: Tier) => {
    if (tier === "courses" && cabinet3dEnabled) {
      void import("./components/CourseCassetteCabinet");
    } else if (tier === "workbench") {
      void import("./components/WorkbenchView");
    } else if (tier === "exam_prep") {
      void import("./components/ExamPrepView");
    }
  };

  useEffect(() => {
    setVisitedTiers((prev) => (prev[store.tier] ? prev : { ...prev, [store.tier]: true }));
    if (store.tier !== "workbench" && workbenchHostRef.current) {
      workbenchHostRef.current.querySelectorAll("video").forEach((v) => {
        try {
          if (!v.paused) v.pause();
        } catch {
          // ignore media pause errors
        }
      });
    }
  }, [store.tier]);

  useEffect(() => {
    if (!rhineFxEnabled && shouldShowOnboarding()) {
      setOnboardingOpen(true);
    }
  }, [rhineFxEnabled]);

  useEffect(() => {
    if (!cabinet3dEnabled && archiveViewMode === "cabinet") {
      setArchiveViewModeState("grid");
    }
  }, [cabinet3dEnabled, archiveViewMode]);

  useEffect(() => {
    document.documentElement.dataset.motionDecor = String(rhineFxEnabled && store.motionDecor);
    document.documentElement.dataset.rhineCursor = String(rhineFxEnabled);
  }, [rhineFxEnabled, store.motionDecor]);

  useEffect(() => {
    if (store.tier !== "workbench" && store.tier !== "exam_prep") {
      mainRef.current?.scrollTo({ top: 0 });
    }
  }, [store.tier]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (cabinet3dEnabled) {
        void import("./components/CourseCassetteCabinet");
      }
      void import("./components/WorkbenchView");
      void import("./components/ExamPrepView");
    }, 800);
    return () => clearTimeout(timer);
  }, [cabinet3dEnabled]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const t = setInterval(() => {
      setNowStr(
        new Date().toLocaleTimeString("zh-CN", { hour12: false, hour: "2-digit", minute: "2-digit" })
      );
    }, 15000);
    return () => clearInterval(t);
  }, []);

  const navItems: { id: Tier; label: string; code: string; icon: React.ReactNode }[] = [
    { id: "overview", label: "总览控制台", code: "01 // COMMAND", icon: <Activity className="h-4 w-4" /> },
    { id: "courses", label: "课程档案", code: "02 // ARCHIVE", icon: <BookOpen className="h-4 w-4" /> },
    { id: "workbench", label: "学习工作台", code: "03 // WORKBENCH", icon: <Layers className="h-4 w-4" /> },
    { id: "exam_prep", label: "考前复习", code: "04 // EXAM_PREP", icon: <BookOpenCheck className="h-4 w-4" /> },
    { id: "schedule", label: "课程规划", code: "05 // PLANNER", icon: <Calendar className="h-4 w-4" /> },
    { id: "modules", label: "模块中心", code: "06 // MODULES", icon: <Puzzle className="h-4 w-4" /> },
    { id: "settings", label: "系统设置", code: "07 // CONFIG", icon: <Settings className="h-4 w-4" /> },
  ];

  const totalSessions = store.courses.reduce((acc, c) => acc + (c.sessions?.length ?? 0), 0);
  const sereneEase = [0.22, 1, 0.36, 1] as const;

  return (
    <MotionConfig reducedMotion="user">
      <div className="rl-app-shell rhine-grid-bg relative flex h-screen w-screen flex-col overflow-hidden border border-[var(--rl-line)] text-[var(--rl-ink)]">
        <RhineAmbientDecor theme={store.theme} active={rhineFxEnabled && store.motionDecor} />
        {rhineFxEnabled && (
          <RhineBootIntro
            engineReady={Boolean(store.config)}
            appVersion={store.appUpdate.localVersion}
            onComplete={() => {
              if (shouldShowOnboarding()) setOnboardingOpen(true);
            }}
          />
        )}
        {rhineFxEnabled && <RhineCursor />}
        <RhineOnboardingModal
          open={onboardingOpen}
          onClose={() => setOnboardingOpen(false)}
          onNavigateTier={(t) => store.setTier(t)}
        />

        {/* Top Light Serene Header */}
        <header className="rl-header drag-region relative z-10 flex h-12 shrink-0 items-center justify-between px-5">
          <div className="flex items-center gap-3.5">
            <div className="flex h-7 w-7 items-center justify-center bg-[var(--rl-signal)] text-[var(--rl-signal-ink)]">
              <Terminal className="h-4 w-4 stroke-[2.2]" />
            </div>
            <span className="font-mono-tech text-sm font-bold tracking-[0.22em] text-[var(--rl-ink)]">
              YANHE // 延河终端
            </span>
            <span className="flex items-center gap-1" aria-hidden="true">
              <span className="h-1.5 w-3 bg-[var(--rl-accent)]" />
              <span className="h-1.5 w-1.5 bg-[var(--rl-line-strong)]" />
              <span className="h-1.5 w-1 bg-[var(--rl-line)]" />
            </span>
            <span className="border border-[var(--rl-line)] bg-[var(--rl-surface)] px-2.5 py-0.5 font-mono-tech text-[11px] font-medium text-[var(--rl-accent)]">
              v{store.appUpdate.localVersion}
            </span>
            {store.appUpdate.hasUpdate && (
              <TechTooltip compact label={`发现新版本 v${store.appUpdate.remoteVersion}，点击前往更新`}>
                <button
                  onClick={openUpdateSettings}
                  className="no-drag flex items-center gap-1 border border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] px-2 py-0.5 font-mono-tech text-[10px] font-bold text-[var(--rl-accent)] animate-pulse hover:bg-[var(--rl-accent)] hover:text-[var(--rl-signal-ink)]"
                >
                  NEW v{store.appUpdate.remoteVersion}
                </button>
              </TechTooltip>
            )}
          </div>

          <div className="no-drag flex items-center gap-3">
            <TechTooltip termKey="knowledge_graph">
              <button
                onClick={() => setKgOpen(true)}
                className="flex items-center gap-1.5 border border-[var(--rl-line)] bg-[var(--rl-surface)] px-2.5 py-1 font-mono-tech text-[11px] text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)]"
              >
                <Network className="h-3.5 w-3.5 text-[var(--rl-accent)]" />
                <span>{kgEnabled ? "全库检索 / 图谱" : "全库检索"}</span>
              </button>
            </TechTooltip>
            <TechTooltip termKey="setting_theme_mode">
              <button
                onClick={() => store.setTheme((prev) => getNextThemeMode(prev))}
                className="flex items-center gap-1.5 border border-[var(--rl-line)] bg-[var(--rl-surface)] px-2.5 py-1 font-mono-tech text-[11px] text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)]"
              >
                <Sun className="h-3.5 w-3.5 text-[var(--rl-accent)]" />
                <span>{getThemeMeta(store.theme).shortLabel}</span>
              </button>
            </TechTooltip>

            <TechTooltip termKey="cmd_palette">
              <button
                onClick={() => setCmdOpen(true)}
                className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-surface)] px-2 py-1 font-mono-tech text-[10px] text-[var(--rl-muted)] transition-colors hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
              >
                <span>命令</span>
                <span className="rl-kbd">
                  Ctrl+K
                </span>
              </button>
            </TechTooltip>

            <TechTooltip termKey="gpu_accel">
              <div className="flex items-center gap-2 border border-[var(--rl-line)] bg-[var(--rl-surface)] px-3 py-1 font-mono-tech text-xs">
                <span className="relative flex h-2 w-2 items-center justify-center">
                  {store.hardware?.gpu_available && (
                    <span className="rhine-ping absolute inset-0 rounded-full bg-[var(--rl-accent)]" />
                  )}
                  <span
                    className={`relative h-2 w-2 rounded-full ${
                      store.hardware?.gpu_available ? "bg-[var(--rl-accent)]" : "bg-[var(--rl-line-strong)]"
                    }`}
                  />
                </span>
                <Cpu className="h-3.5 w-3.5 text-[var(--rl-muted)]" />
                <span className="text-[var(--rl-ink)]">
                  {store.hardware ? `${store.hardware.backend.toUpperCase()} · ${store.hardware.device_name}` : "探测硬件中..."}
                </span>
              </div>
            </TechTooltip>

            <div className="flex items-center gap-1">
              <button
                onClick={() => window.yanheDesktop?.minimize()}
                className="flex h-8 w-8 items-center justify-center border border-transparent text-[var(--rl-muted)] transition-colors hover:border-[var(--rl-line)] hover:bg-[var(--rl-surface)] hover:text-[var(--rl-ink)]"
              >
                <Minus className="h-4 w-4" />
              </button>
              <button
                onClick={() => window.yanheDesktop?.maximize()}
                className="flex h-8 w-8 items-center justify-center border border-transparent text-[var(--rl-muted)] transition-colors hover:border-[var(--rl-line)] hover:bg-[var(--rl-surface)] hover:text-[var(--rl-ink)]"
              >
                <Square className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => window.yanheDesktop?.close()}
                className="flex h-8 w-8 items-center justify-center border border-transparent text-[var(--rl-muted)] transition-colors hover:border-[var(--rl-danger-line)] hover:bg-[var(--rl-danger-soft)] hover:text-[var(--rl-danger)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </header>

        {/* Main Content */}
        <div className="rl-app-main relative z-10 flex flex-1 overflow-hidden">
          <aside className="rl-sidebar flex w-56 shrink-0 flex-col justify-between p-4">
            <div className="space-y-1.5">
              {navItems.map((item) => {
                const active = store.tier === item.id;
                return (
                  <button
                    key={item.id}
                    data-active={active}
                    onMouseEnter={() => preloadTier(item.id)}
                    onClick={() => store.setTier(item.id)}
                    className="wb-nav-item flex w-full flex-col"
                  >
                    {active ? (
                      <motion.span
                        layoutId="nav-active-tick"
                        transition={{ duration: 0.28, ease: sereneEase }}
                        className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] bg-[var(--rl-accent)]"
                      />
                    ) : (
                      <span className="absolute left-0 top-1/2 h-3.5 w-[2px] -translate-y-1/2 bg-[var(--rl-line-strong)]" />
                    )}
                    <div className="flex items-center justify-between">
                      <span className="whitespace-nowrap font-mono-tech text-[10px] tracking-[0.16em] opacity-75">
                        {item.code}
                      </span>
                      <span className={active ? "text-[var(--rl-accent)]" : "opacity-55"}>{item.icon}</span>
                    </div>
                    <div className="mt-0.5 text-sm font-medium">{item.label}</div>
                  </button>
                );
              })}
            </div>

            <div className="space-y-2 border-t border-[var(--rl-line)] pt-3">
              <div className="h-px w-full bg-[var(--rl-line)]" />
              <div className="flex items-center justify-between">
                <span className="font-mono-tech text-[9px] tracking-[0.2em] text-[var(--rl-muted)]">
                  TELEMETRY
                </span>
                <div className="flex h-3 items-end gap-[2px]">
                  {[0, 0.25, 0.5, 0.75].map((delay, idx) => (
                    <span
                      key={idx}
                      style={{ animationDelay: `${delay}s` }}
                      className="rhine-eq-bar h-3 w-[2px] bg-[var(--rl-accent)]"
                    />
                  ))}
                </div>
              </div>
              <TechTooltip termKey="local_first">
                <button
                  type="button"
                  onClick={() => void window.yanheDesktop?.openPath(store.downloadRoot)}
                  className="group w-full border border-[var(--rl-line)] bg-[var(--rl-surface)]/70 p-2 text-left transition-colors hover:border-[var(--rl-accent)]"
                >
                  <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--rl-ink)]">
                    <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[var(--rl-accent)]" />
                    <span className="font-mono-tech">download/</span>
                  </div>
                  <div className="mt-1 break-all font-mono-tech text-[10px] leading-relaxed text-[var(--rl-muted)] group-hover:text-[var(--rl-ink-2)]">
                    {store.downloadRoot}
                  </div>
                </button>
              </TechTooltip>
              <div className="flex items-center justify-between pt-1 font-mono-tech text-[9px] tracking-[0.18em] text-[var(--rl-muted)]">
                <span>POWERED BY <b className="text-[var(--rl-ink)]">RHINE LAB</b></span>
                <span className="h-[3px] w-4 bg-[var(--rl-ink)]" />
              </div>
            </div>
          </aside>

          {/* Full-bleed Viewport */}
          <main ref={mainRef} className="flex-1 overflow-y-auto p-6">
            <Suspense fallback={<RhineModuleSkeleton />}>
              {/* Keep-alive heavy routes: instant 0ms switch-back with preserved state & scroll */}
              {visitedTiers.workbench && (
                <div
                  ref={workbenchHostRef}
                  className={store.tier === "workbench" ? "h-full" : "hidden"}
                  aria-hidden={store.tier !== "workbench"}
                >
                  <motion.div
                    key={store.tier === "workbench" ? "workbench-active" : "workbench-idle"}
                    initial={store.tier === "workbench" && rhineFxEnabled && store.motionDecor ? { opacity: 0 } : false}
                    animate={{ opacity: 1 }}
                    transition={
                      rhineFxEnabled && store.motionDecor
                        ? { duration: 0.14, ease: sereneEase }
                        : { duration: 0 }
                    }
                    className="h-full"
                  >
                    <WorkbenchView
                    engineUrl={ENGINE_URL}
                    courses={store.courses}
                    plugins={store.plugins}
                    activeSessionDir={store.activeSessionDir}
                    setActiveSessionDir={store.setActiveSessionDir}
                    sessionDetail={store.sessionDetail}
                    notesDraft={store.notesDraft}
                    setNotesDraft={store.setNotesDraft}
                    aiAnswer={store.aiAnswer}
                    askingAi={store.askingAi}
                    linkedTimeSec={store.linkedTimeSec}
                    linkedSlideIndex={store.linkedSlideIndex}
                    syncPulse={store.syncPulse}
                    onJumpToTime={store.jumpToTime}
                    onJumpToSlide={store.jumpToSlide}
                    mistakes={store.mistakes}
                    pomoStats={store.pomoStats}
                    packResult={store.packResult}
                    costInfo={store.costInfo}
                    onExport={store.handleExport}
                    onExportHandout={store.handleExportHandout}
                    onResumeSession={store.handleResumeSession}
                    onSaveNotes={store.handleSaveNotes}
                    onCaptureSlide={store.handleCaptureSlide}
                    onReorderSlides={store.handleReorderSlides}
                    onDeleteSlide={store.handleDeleteSlide}
                    onEnhanceSlide={store.handleEnhanceSlide}
                    onImportSlides={store.handleImportSlides}
                    onMergeSlides={store.handleMergeSlides}
                    onAskAi={store.handleAskAi}
                    onReproofTranscript={store.handleReproofTranscript}
                    onGenerateStudyPack={store.handleGenerateStudyPack}
                    onRefineNotes={store.handleRefineNotesSelection}
                    onExportEcosystem={store.handleExportEcosystem}
                    onLogPomodoro={store.handleLogPomodoro}
                    onAddMistake={store.handleAddMistake}
                    onDeleteMistake={store.handleDeleteMistake}
                    />
                  </motion.div>
                </div>
              )}

              {visitedTiers.exam_prep && (
                <div
                  className={store.tier === "exam_prep" ? "h-full" : "hidden"}
                  aria-hidden={store.tier !== "exam_prep"}
                >
                  <motion.div
                    key={store.tier === "exam_prep" ? "exam-active" : "exam-idle"}
                    initial={store.tier === "exam_prep" && rhineFxEnabled && store.motionDecor ? { opacity: 0 } : false}
                    animate={{ opacity: 1 }}
                    transition={
                      rhineFxEnabled && store.motionDecor
                        ? { duration: 0.14, ease: sereneEase }
                        : { duration: 0 }
                    }
                    className="h-full"
                  >
                    <ExamPrepView
                    courses={store.courses}
                    overview={store.examPrepOverview}
                    busy={store.examPrepBusy}
                    engineOnline={Boolean(store.config)}
                    compactRunningSessionDir={store.compactRunningSessionDir}
                    compactQueuedDirs={store.compactQueuedDirs}
                    notice={store.examPrepNotice}
                    onDismissNotice={() => store.setExamPrepNotice(null)}
                    onLoadOverview={store.loadExamPrepOverview}
                    onGenerateCompact={store.handleGenerateCompactNote}
                    onSaveCompact={store.handleSaveCompactNote}
                    onBatchCompact={store.handleBatchCompactCourse}
                    onCancelBatchCompact={store.handleCancelBatchCompact}
                    onUpdateProgress={store.handleUpdateExamProgress}
                    onGenerateCheatsheet={store.handleGenerateCourseCheatsheet}
                    onExportBundle={store.handleExportExamBundle}
                    onExportSessionCompact={store.handleExportSessionCompact}
                    onSaveSyllabus={store.handleSaveExamSyllabus}
                    onUploadSyllabus={store.handleUploadExamSyllabus}
                    onImportMaterial={store.handleImportExamMaterial}
                    onDeleteSession={store.handleDeleteExamSession}
                    onOpenInWorkbench={(sessDir, slideNum) => {
                      store.openSessionInWorkbench(sessDir, slideNum);
                    }}
                    onLogPomodoro={store.handleLogPomodoro}
                    onNotifyInfo={store.notifyInfo}
                    />
                  </motion.div>
                </div>
              )}

              <AnimatePresence mode="wait">
                {store.tier === "overview" && (
                  <motion.div
                    key={`overview-${store.theme}`}
                    initial={pageMotion.initial}
                    animate={pageMotion.animate}
                    exit={{ ...pageMotion.exit, transition: pageMotion.exitTransition }}
                    transition={pageMotion.transition}
                  >
                    <OverviewConsole
                  nowStr={nowStr}
                  motionDecor={rhineFxEnabled && store.motionDecor}
                  totalSessions={totalSessions}
                  courses={store.courses}
                  scheduleCount={store.scheduleCount}
                  hasSavedToken={store.hasSavedToken}
                  sourceMode={store.sourceMode}
                  setSourceMode={store.setSourceMode}
                  setTier={store.setTier}
                  yanheSessionId={store.yanheSessionId}
                  setYanheSessionId={store.setYanheSessionId}
                  setYanheInspectInfo={store.setYanheInspectInfo}
                  uploadedTranscript={store.uploadedTranscript}
                  setUploadedTranscript={store.setUploadedTranscript}
                  handleInspectYanhe={store.handleInspectYanhe}
                  handleRunPipeline={store.handleRunPipeline}
                  running={store.running}
                  pendingJobsCount={store.pendingJobsCount}
                  pendingJobLabels={store.pendingJobLabels}
                  onClearPendingJobs={store.clearPendingJobs}
                  batchSubMode={store.batchSubMode}
                  setBatchSubMode={store.setBatchSubMode}
                  courseIdInput={store.courseIdInput}
                  setCourseIdInput={store.setCourseIdInput}
                  handleInspectCourse={store.handleInspectCourse}
                  courseSessions={store.courseSessions}
                  batchCourseName={store.batchCourseName}
                  selectedBatchIds={store.selectedBatchIds}
                  setSelectedBatchIds={store.setSelectedBatchIds}
                  isSessionArchived={store.isSessionArchived}
                  pipelineOptions={store.pipelineOptions}
                  setPipelineOptions={store.setPipelineOptions}
                  notePreset={store.config?.llm?.note_preset}
                  noteSourceFocus={store.config?.llm?.note_source_focus}
                  onUpdateNoteOptions={(patch) => {
                    store.saveConfigPatch((c: any) => ({
                      ...c,
                      llm: {
                        ...c.llm,
                        ...(patch.notePreset ? { note_preset: patch.notePreset } : {}),
                        ...(patch.noteSourceFocus ? { note_source_focus: patch.noteSourceFocus } : {}),
                      },
                    }));
                  }}
                  rawSessionIdsText={store.rawSessionIdsText}
                  setRawSessionIdsText={store.setRawSessionIdsText}
                  parsedManualIds={store.parsedManualIds}
                  localCourseName={store.localCourseName}
                  setLocalCourseName={store.setLocalCourseName}
                  localSessionLabel={store.localSessionLabel}
                  setLocalSessionLabel={store.setLocalSessionLabel}
                  videoPath={store.videoPath}
                  setVideoPath={store.setVideoPath}
                  localSlidesPath={store.localSlidesPath}
                  setLocalSlidesPath={store.setLocalSlidesPath}
                  statusBanner={store.statusBanner}
                  progress={store.progress}
                  progressHistory={store.progressHistory}
                  taskStartedAt={store.taskStartedAt}
                  engineUrl={ENGINE_URL}
                  onOpenSession={(path) => {
                    store.setActiveSessionDir(path);
                    store.setTier("workbench");
                  }}
                    />
                  </motion.div>
                )}

                {store.tier === "courses" && (
                  <motion.div
                    key={`courses-${store.theme}`}
                    initial={pageMotion.initial}
                    animate={pageMotion.animate}
                    exit={{ ...pageMotion.exit, transition: pageMotion.exitTransition }}
                    transition={pageMotion.transition}
                  >
                    <CourseArchiveView
                  courses={store.courses}
                  downloadRoot={store.downloadRoot}
                  cabinet3dEnabled={cabinet3dEnabled}
                  archiveViewMode={cabinet3dEnabled ? archiveViewMode : "grid"}
                  setArchiveViewMode={setArchiveViewMode}
                  confirmDeleteKey={store.confirmDeleteKey}
                  movingSessionDir={store.movingSessionDir}
                  moveTargetCourse={store.moveTargetCourse}
                  setMovingSessionDir={store.setMovingSessionDir}
                  setMoveTargetCourse={store.setMoveTargetCourse}
                  onOpenSession={(path) => {
                    store.setActiveSessionDir(path);
                    store.setTier("workbench");
                  }}
                  onResumeSession={store.handleResumeSession}
                  onMoveSession={store.handleMoveSession}
                  onDragMoveSession={store.handleDragMoveSession}
                  onRenameCourse={store.handleRenameCourse}
                  onRenameSession={store.handleRenameSession}
                  onReorderCourses={store.handleReorderCourses}
                  onReorderCourseSessions={store.handleReorderCourseSessions}
                  onDeleteSession={store.handleDeleteSession}
                  onDeleteCourse={store.handleDeleteCourse}
                    />
                  </motion.div>
                )}

                {store.tier === "schedule" && (
                  <motion.div
                    key={`schedule-${store.theme}`}
                    initial={pageMotion.initial}
                    animate={pageMotion.animate}
                    exit={{ ...pageMotion.exit, transition: pageMotion.exitTransition }}
                    transition={pageMotion.transition}
                    className="h-full"
                  >
                    <ScheduleView
                    engineUrl={ENGINE_URL}
                    courses={store.courses}
                    items={store.scheduleItems}
                    onSaveItem={store.handleSaveScheduleItem}
                    onToggleDone={store.handleToggleScheduleDone}
                    onConfirmItem={store.handleConfirmScheduleItem}
                    onConfirmAll={store.handleConfirmAllSchedule}
                    onClearPending={store.handleClearPendingSchedule}
                    onDeleteItem={store.handleDeleteScheduleItem}
                    onExtractDdl={store.handleExtractDdlFromSession}
                    onImportDdlImage={store.handleImportDdlImage}
                    onResetAll={store.handleResetSchedule}
                    onImportBit={store.handleImportBitSchedule}
                    onNotifyInfo={store.notifyInfo}
                    onNotifyError={store.notifyError}
                    />
                  </motion.div>
                )}

                {store.tier === "modules" && (
                  <motion.div
                    key={`modules-${store.theme}`}
                    initial={pageMotion.initial}
                    animate={pageMotion.animate}
                    exit={{ ...pageMotion.exit, transition: pageMotion.exitTransition }}
                    transition={pageMotion.transition}
                  >
                    <ModulesView
                    plugins={store.plugins}
                    onTogglePlugin={store.handleTogglePlugin}
                    onApplyPreset={store.handleApplyPluginPreset}
                    onNavigateTier={store.setTier}
                    onOpenKnowledgeGraph={() => setKgOpen(true)}
                    />
                  </motion.div>
                )}

                {store.tier === "settings" && (
                  <motion.div
                    key={`settings-${store.theme}`}
                    initial={pageMotion.initial}
                    animate={pageMotion.animate}
                    exit={{ ...pageMotion.exit, transition: pageMotion.exitTransition }}
                    transition={pageMotion.transition}
                  >
                    <SettingsView
                    engineUrl={ENGINE_URL}
                    tokenStatus={store.tokenStatus}
                    config={store.config}
                    downloadRoot={store.downloadRoot}
                    onChangeDownloadRoot={store.handleChangeDownloadRoot}
                    saveConfigPatch={store.saveConfigPatch}
                    yanheToken={store.yanheToken}
                    setYanheToken={store.setYanheToken}
                    hasSavedToken={store.hasSavedToken}
                    onSaveToken={store.handleSaveToken}
                    llmApiKey={store.llmApiKey}
                    setLlmApiKey={store.setLlmApiKey}
                    modelKeyMasked={store.modelKeyMasked}
                    onSaveModelKey={store.handleSaveModelKey}
                    asrApiKey={store.asrApiKey}
                    setAsrApiKey={store.setAsrApiKey}
                    asrKeyMasked={store.asrKeyMasked}
                    onSaveAsrKey={store.handleSaveAsrKey}
                    theme={store.theme}
                    setTheme={store.setTheme}
                    motionDecor={rhineFxEnabled && store.motionDecor}
                    setMotionDecor={store.setMotionDecor}
                    desktopNotify={store.desktopNotify}
                    setDesktopNotify={store.setDesktopNotify}
                    appUpdate={store.appUpdate}
                    onCheckAppUpdate={store.handleCheckAppUpdate}
                    onApplyAppUpdate={store.handleApplyAppUpdate}
                    onRestartAppUpdate={store.handleRestartAfterUpdate}
                    onReplayOnboarding={() => setOnboardingOpen(true)}
                    initialTab={settingsTabJump?.tab}
                    tabJumpSeq={settingsTabJump?.seq}
                    />
                  </motion.div>
                )}
              </AnimatePresence>
            </Suspense>
          </main>
        </div>
        <CommandPalette
          open={cmdOpen}
          onClose={() => setCmdOpen(false)}
          actions={(() => {
            const acts: CommandAction[] = [
              { id: "nav-overview", label: "01 总览控制台", group: "页面跳转", onSelect: () => store.setTier("overview") },
              { id: "nav-courses", label: "02 课程档案", group: "页面跳转", onSelect: () => store.setTier("courses") },
              { id: "nav-workbench", label: "03 学习工作台", group: "页面跳转", onSelect: () => store.setTier("workbench") },
              { id: "nav-exam-prep", label: "04 考前复习", group: "页面跳转", onSelect: () => store.setTier("exam_prep") },
              { id: "nav-schedule", label: "05 课程规划", group: "页面跳转", onSelect: () => store.setTier("schedule") },
              { id: "nav-modules", label: "06 模块中心", group: "页面跳转", onSelect: () => store.setTier("modules") },
              { id: "nav-settings", label: "07 系统设置", group: "页面跳转", onSelect: () => store.setTier("settings") },
              {
                id: "act-kg-search",
                label: kgEnabled ? "全库转写检索 & 跨课程知识图谱" : "全库转写检索（搜原话）",
                group: "系统工具",
                onSelect: () => setKgOpen(true),
              },
              {
                id: "act-theme",
                label: "切换下一套界面皮肤",
                group: "系统工具",
                hint: getThemeMeta(store.theme).label,
                onSelect: () => store.setTheme((t) => getNextThemeMode(t)),
              },
              ...THEME_REGISTRY.map((t) => ({
                id: `act-theme-${t.id}`,
                label: `皮肤：${t.label}（${t.desc}）`,
                group: "界面皮肤",
                hint: store.theme === t.id ? "当前" : t.isDark ? "暗色" : "亮色",
                onSelect: () => store.setTheme(t.id),
              })),
              {
                id: "act-ics",
                label: "导出课程规划为系统日历 (.ics)",
                group: "系统工具",
                onSelect: () => window.open(`${ENGINE_URL}/api/schedule/export-ics`, "_blank"),
              },
              {
                id: "act-backup",
                label: "整库打包备份 (ZIP)",
                group: "系统工具",
                onSelect: () => void store.handleBackupLibrary(false),
              },
            ];
            for (const c of store.courses) {
              for (const s of c.sessions || []) {
                acts.push({
                  id: `sess-${s.path}`,
                  label: `${c.course_name} · ${s.label}`,
                  group: "课程课次",
                  hint: s.has_notes ? "已生成笔记" : "待处理",
                  onSelect: () => {
                    store.setActiveSessionDir(s.path);
                    store.setTier("workbench");
                  },
                });
              }
            }
            return acts;
          })()}
        />
        <Suspense fallback={null}>
          <KnowledgeAndSearchModal
            open={kgOpen}
            onClose={() => setKgOpen(false)}
            engineUrl={ENGINE_URL}
            graphEnabled={kgEnabled}
            onJumpToSession={(dir) => {
              store.setActiveSessionDir(dir);
              store.setTier("workbench");
            }}
          />
        </Suspense>

        <AnimatePresence>
          {store.appUpdate.hasUpdate &&
            store.appUpdate.remoteVersion !== store.dismissedUpdateVersion &&
            store.tier !== "settings" && (
              <motion.div
                key={`update-card-${store.appUpdate.remoteVersion}`}
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 12 }}
                transition={{ duration: 0.22, ease: sereneEase }}
                className="fixed bottom-6 left-20 z-[9990] w-80 border border-[var(--rl-accent)] bg-[var(--rl-surface)]/95 p-3.5 text-xs shadow-[0_14px_36px_var(--rl-shadow)] backdrop-blur-md"
              >
                <div className="flex items-center justify-between gap-2 border-b border-[var(--rl-line)] pb-2">
                  <span className="font-mono-tech text-[10px] font-bold tracking-wider text-[var(--rl-accent)]">
                    UPDATE // 发现新版本 v{store.appUpdate.remoteVersion}
                  </span>
                  <button
                    onClick={() => store.dismissAppUpdate(store.appUpdate.remoteVersion)}
                    title="忽略此版本"
                    className="text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="mt-2 font-mono-tech text-[11px] text-[var(--rl-ink)]">
                  {store.appUpdate.updateKind === "ui_bundle"
                    ? "MODE // 轻量界面热更 (~4.5 MB)"
                    : "MODE // 完整安装包升级"}
                </div>
                {store.appUpdate.releaseNotes && (
                  <div className="mt-1.5 line-clamp-4 whitespace-pre-wrap text-[11px] leading-relaxed text-[var(--rl-ink-2)]">
                    {stripReleaseNotesMarkdown(store.appUpdate.releaseNotes)}
                  </div>
                )}
                <div className="mt-3 flex items-center gap-2">
                  <button
                    onClick={() => {
                      openUpdateSettings();
                      void store.handleApplyAppUpdate();
                    }}
                    disabled={store.appUpdate.status === "updating"}
                    className="flex-1 bg-[var(--rl-accent)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--rl-signal-ink)] hover:opacity-90 disabled:opacity-50"
                  >
                    {store.appUpdate.status === "updating" ? `更新中 ${store.appUpdate.percent}%` : "立即更新"}
                  </button>
                  <button
                    onClick={openUpdateSettings}
                    className="border border-[var(--rl-line-strong)] bg-[var(--rl-field)] px-2.5 py-1.5 text-[11px] text-[var(--rl-ink)] hover:border-[var(--rl-accent)]"
                  >
                    详情
                  </button>
                  <button
                    onClick={() => store.dismissAppUpdate(store.appUpdate.remoteVersion)}
                    className="px-1.5 py-1.5 text-[11px] text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
                  >
                    忽略
                  </button>
                </div>
              </motion.div>
            )}
          {store.statusBanner && (
            <motion.div
              key={`${store.bannerTone}-${store.statusBanner}`}
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 20 }}
              transition={{ duration: 0.2, ease: sereneEase }}
              className="pointer-events-none fixed right-6 bottom-6 z-[9995] max-w-md"
            >
              <div
                role="alert"
                className={`pointer-events-auto relative overflow-hidden flex items-start justify-between gap-3 border px-4 py-3 text-xs shadow-[0_12px_32px_var(--rl-shadow)] backdrop-blur-md ${
                  store.bannerTone === "error"
                    ? "border-[var(--rl-danger)] bg-[var(--rl-danger-soft)] text-[var(--rl-danger-ink)]"
                    : "border-[var(--rl-accent)] bg-[var(--rl-surface)]/95 text-[var(--rl-ink)]"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`rhine-toast-stream pointer-events-none absolute top-0 left-0 h-[2px] w-1/2 ${
                    store.bannerTone === "error"
                      ? "bg-gradient-to-r from-transparent via-red-400 to-transparent"
                      : "bg-gradient-to-r from-transparent via-[var(--rl-accent)] to-transparent"
                  }`}
                />
                <div className="leading-relaxed">
                  <span
                    className={`mr-2 font-mono-tech text-[10px] font-bold uppercase ${
                      store.bannerTone === "error" ? "text-[var(--rl-danger)]" : "text-[var(--rl-accent)]"
                    }`}
                  >
                    {store.bannerTone === "error" ? "FAULT // 异常提示" : "SYS // 系统通知"}
                  </span>
                  <span>{store.statusBanner}</span>
                </div>
                <TechTooltip compact label="关闭提示">
                  <button
                    onClick={() => store.setStatusBanner(null)}
                    className="shrink-0 opacity-75 transition-opacity hover:opacity-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </TechTooltip>
                <motion.div
                  aria-hidden="true"
                  initial={{ scaleX: 1 }}
                  animate={{ scaleX: 0 }}
                  transition={{
                    duration: store.bannerTone === "error" ? 10 : 5,
                    ease: "linear",
                  }}
                  style={{ transformOrigin: "left center" }}
                  className={`pointer-events-none absolute right-0 bottom-0 left-0 h-[2px] ${
                    store.bannerTone === "error"
                      ? "bg-[var(--rl-danger)]"
                      : "rhine-progress-stripes bg-[var(--rl-accent)]/85"
                  }`}
                />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
