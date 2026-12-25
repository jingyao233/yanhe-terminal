import React, { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, FileVideo, Globe, ListChecks, Play, ShieldCheck } from "lucide-react";
import { RhineCheckbox, RhinePanelFrame, RhineReticle, RhineRollingDigits, RhineSelect } from "../RhineDecorations";
import { TechTooltip } from "../TechTooltip";
import { TelemetryProgressPanel, type TelemetryEvent } from "../TelemetryProgressPanel";
import type { PipelineStepOptions, SourceMode, Tier } from "../../store/useStudioStore";

interface OverviewConsoleProps {
  nowStr: string;
  motionDecor: boolean;
  totalSessions: number;
  courses: any[];
  scheduleCount: number;
  hasSavedToken: boolean;
  sourceMode: SourceMode;
  setSourceMode: (m: SourceMode) => void;
  setTier: (t: Tier) => void;
  yanheSessionId: string;
  setYanheSessionId: (v: string) => void;
  setYanheInspectInfo: (v: { title: string; course_name: string } | null) => void;
  uploadedTranscript: string;
  setUploadedTranscript: (v: string) => void;
  handleInspectYanhe: () => void;
  handleRunPipeline: () => void;
  running: boolean;
  pendingJobsCount?: number;
  pendingJobLabels?: string[];
  onClearPendingJobs?: () => void;
  batchSubMode: "course" | "ids";
  setBatchSubMode: (m: "course" | "ids") => void;
  courseIdInput: string;
  setCourseIdInput: (v: string) => void;
  handleInspectCourse: () => void;
  courseSessions: Array<{ session_id: string; title: string }>;
  batchCourseName: string;
  selectedBatchIds: string[];
  setSelectedBatchIds: React.Dispatch<React.SetStateAction<string[]>>;
  isSessionArchived: (courseName: string, sessionTitle: string, sessionId?: string) => boolean;
  pipelineOptions: PipelineStepOptions;
  setPipelineOptions: React.Dispatch<React.SetStateAction<PipelineStepOptions>>;
  notePreset?: string;
  noteSourceFocus?: string;
  onUpdateNoteOptions?: (patch: { notePreset?: string; noteSourceFocus?: string }) => void;
  rawSessionIdsText: string;
  setRawSessionIdsText: (v: string) => void;
  parsedManualIds: string[];
  localCourseName: string;
  setLocalCourseName: (v: string) => void;
  localSessionLabel: string;
  setLocalSessionLabel: (v: string) => void;
  videoPath: string;
  setVideoPath: (v: string) => void;
  localSlidesPath: string;
  setLocalSlidesPath: (v: string) => void;
  statusBanner: string | null;
  progress: TelemetryEvent | null;
  progressHistory: TelemetryEvent[];
  taskStartedAt: number | null;
  engineUrl?: string;
  onOpenSession: (path: string) => void;
}

const SERENE_EASE = [0.22, 1, 0.36, 1] as const;

export const OverviewConsole: React.FC<OverviewConsoleProps> = ({
  nowStr,
  motionDecor,
  totalSessions,
  courses,
  scheduleCount,
  hasSavedToken,
  sourceMode,
  setSourceMode,
  setTier,
  yanheSessionId,
  setYanheSessionId,
  setYanheInspectInfo,
  uploadedTranscript,
  setUploadedTranscript,
  handleInspectYanhe,
  handleRunPipeline,
  running,
  pendingJobsCount = 0,
  pendingJobLabels = [],
  onClearPendingJobs,
  batchSubMode,
  setBatchSubMode,
  courseIdInput,
  setCourseIdInput,
  handleInspectCourse,
  courseSessions,
  batchCourseName,
  selectedBatchIds,
  setSelectedBatchIds,
  isSessionArchived,
  pipelineOptions,
  setPipelineOptions,
  notePreset = "detailed",
  noteSourceFocus = "balanced",
  onUpdateNoteOptions,
  rawSessionIdsText,
  setRawSessionIdsText,
  parsedManualIds,
  localCourseName,
  setLocalCourseName,
  localSessionLabel,
  setLocalSessionLabel,
  videoPath,
  setVideoPath,
  localSlidesPath,
  setLocalSlidesPath,
  statusBanner,
  progress,
  progressHistory,
  taskStartedAt,
  engineUrl = "http://127.0.0.1:18765",
  onOpenSession,
}) => {
  const enterTransition = (delay: number) =>
    motionDecor ? { duration: 0.24, delay, ease: SERENE_EASE } : { duration: 0 };

  const [optionalImportOpen, setOptionalImportOpen] = useState(false);
  const [batchPaused, setBatchPaused] = useState(false);

  const recentCourses = useMemo(() => {
    const getCourseTime = (c: any): string => {
      if (c?.latest_processed_at) return String(c.latest_processed_at);
      let latest = "";
      for (const s of c?.sessions ?? []) {
        const ts = String(s?.processed_at || s?.meta?.processed_at || "");
        if (ts > latest) latest = ts;
      }
      return latest;
    };
    const getSessTime = (s: any): string =>
      String(s?.processed_at || s?.meta?.processed_at || "");

    return [...courses]
      .sort((a, b) => getCourseTime(b).localeCompare(getCourseTime(a)))
      .slice(0, 4)
      .map((c) => ({
        ...c,
        recentSessions: [...(c?.sessions ?? [])]
          .sort((a, b) => getSessTime(b).localeCompare(getSessTime(a)))
          .slice(0, 3),
      }));
  }, [courses]);

  const extractYanheId = (raw: string, kind: "session" | "course"): string => {
    const text = raw.trim();
    if (!text) return "";
    if (/^\d+$/.test(text)) return text;
    if (kind === "session") {
      const m =
        text.match(/(?:session_id|video_id|sessionId|id)=([0-9]{4,})/i) ||
        text.match(/\/(?:video|session|live|playback)\/([0-9]{4,})/i) ||
        text.match(/\/([0-9]{5,})(?:[/?#]|$)/);
      if (m) return m[1];
    } else {
      const m =
        text.match(/(?:course_id|courseId)=([0-9]{3,})/i) ||
        text.match(/\/course\/([0-9]{3,})/i) ||
        text.match(/\/([0-9]{4,})(?:[/?#]|$)/);
      if (m) return m[1];
    }
    return raw;
  };
  const [batchCancelling, setBatchCancelling] = useState(false);
  const [batchActionErr, setBatchActionErr] = useState<string | null>(null);

  React.useEffect(() => {
    if (!running) {
      setBatchPaused(false);
      setBatchCancelling(false);
      setBatchActionErr(null);
      return;
    }
    let alive = true;
    void fetch(`${engineUrl}/api/batch/status`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (alive && d && typeof d.paused === "boolean") {
          setBatchPaused(d.paused);
          if (typeof d.cancelled === "boolean") setBatchCancelling(d.cancelled);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [running, engineUrl]);
  const hasOptionalImports = Boolean(localSlidesPath.trim() || uploadedTranscript.trim());
  const optionalImportCount = (localSlidesPath.trim() ? 1 : 0) + (uploadedTranscript.trim() ? 1 : 0);

  const renderOptionalImportDropdown = (
    slidesLabel: string,
    transcriptLabel: string
  ) => (
    <div className="border border-[var(--rl-line)] bg-[var(--rl-surface-soft)]/50">
      <button
        type="button"
        onClick={() => setOptionalImportOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3 py-2 text-xs font-medium text-[var(--rl-ink-2)] transition-colors hover:text-[var(--rl-ink)]"
      >
        <span className="flex items-center gap-2">
          <span>可选：导入老师课件 / 本地逐字稿</span>
          {hasOptionalImports && (
            <span className="border border-[var(--rl-accent)]/50 bg-[var(--rl-accent-soft)] px-1.5 py-0.5 font-mono-tech text-[10px] text-[var(--rl-accent)]">
              已选 {optionalImportCount} 项
            </span>
          )}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 text-[var(--rl-muted)] transition-transform ${
            optionalImportOpen ? "rotate-180 text-[var(--rl-accent)]" : ""
          }`}
        />
      </button>
      {optionalImportOpen && (
        <div className="grid grid-cols-1 gap-3 border-t border-[var(--rl-line)] p-3 md:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--rl-ink-2)]">
              {slidesLabel}
            </label>
            <div className="flex gap-2">
              <input
                value={localSlidesPath}
                onChange={(e) => setLocalSlidesPath(e.target.value)}
                placeholder="支持 .pdf / .pptx / 图片"
                className="min-w-0 flex-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 font-mono-tech text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
              />
              <button
                type="button"
                onClick={async () => {
                  const picked = await window.yanheDesktop?.pickFile([
                    { name: "Slides / PDF", extensions: ["pdf", "pptx", "ppt", "png", "jpg", "jpeg", "webp"] },
                  ]);
                  if (picked) setLocalSlidesPath(picked);
                }}
                className="shrink-0 border border-[var(--rl-line)] bg-[var(--rl-surface-soft)] px-3 py-2 text-xs font-semibold text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)]"
              >
                选择
              </button>
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--rl-ink-2)]">
              <TechTooltip compact label="导入已有逐字稿文件，跳过语音转写">
                {transcriptLabel}
              </TechTooltip>
            </label>
            <div className="flex gap-2">
              <input
                value={uploadedTranscript}
                onChange={(e) => setUploadedTranscript(e.target.value)}
                placeholder="支持 .txt / .srt / .json"
                className="min-w-0 flex-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 font-mono-tech text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
              />
              <button
                type="button"
                onClick={async () => {
                  const picked = await window.yanheDesktop?.pickFile([
                    { name: "Transcript", extensions: ["txt", "srt", "json"] },
                  ]);
                  if (picked) setUploadedTranscript(picked);
                }}
                className="shrink-0 border border-[var(--rl-line)] bg-[var(--rl-surface-soft)] px-3 py-2 text-xs font-semibold text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)]"
              >
                选择
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="grid grid-cols-12 gap-5">
      {/* Clean RhineLab Alabaster Paper Banner */}
      <motion.div
        initial={motionDecor ? { opacity: 0, y: 10 } : false}
        animate={{ opacity: 1, y: 0 }}
        transition={enterTransition(0)}
        className="col-span-12 lg:col-span-8"
      >
        <RhinePanelFrame variant="paper" className="rhine-chamfer flex h-full flex-col justify-between p-6">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 font-mono-tech text-[11px] font-semibold tracking-[0.2em] text-[var(--rl-accent)]">
                <span>RHINE LAB // ARCHIVE TERMINAL</span>
                <span className="inline-flex items-center gap-1.5 bg-[var(--rl-signal)] px-2 py-0.5 text-[10px] text-[var(--rl-signal-ink)]">
                  <span className="relative flex h-1.5 w-1.5 items-center justify-center">
                    <span className="rhine-ping absolute inset-0 bg-[var(--rl-accent)]" />
                    <span className="relative h-1.5 w-1.5 bg-[var(--rl-accent)]" />
                  </span>
                  ONLINE
                </span>
              </div>
              <h1 className="mt-2 text-2xl font-bold tracking-tight text-[var(--rl-ink)]">
                延河终端
              </h1>
            </div>
            <div className="flex items-center gap-5">
              {/* Mini real-time oscilloscope waveform */}
              <div className="hidden items-center sm:flex" aria-hidden="true">
                <svg viewBox="0 0 88 26" className="h-7 w-22 overflow-visible">
                  <line x1="0" y1="13" x2="88" y2="13" stroke="var(--rl-line)" strokeWidth="0.75" strokeDasharray="2 3" />
                  <polyline
                    fill="none"
                    stroke="var(--rl-line-strong)"
                    strokeWidth="1"
                    points="0,13 18,13 24,13 28,6 32,20 36,4 40,17 44,13 60,13 64,9 68,16 72,13 88,13"
                  />
                  <polyline
                    fill="none"
                    stroke="var(--rl-accent)"
                    strokeWidth="1.4"
                    className="rhine-ecg-line"
                    points="0,13 18,13 24,13 28,6 32,20 36,4 40,17 44,13 60,13 64,9 68,16 72,13 88,13"
                  />
                </svg>
              </div>
              <div className="text-right">
                <div className="font-mono-tech text-4xl font-light tracking-tight text-[var(--rl-ink)]">
                  <RhineRollingDigits value={nowStr} />
                </div>
                <div className="font-mono-tech text-[10px] tracking-widest text-[var(--rl-muted)]">
                  LOCAL TIME
                </div>
              </div>
              <RhineReticle size={56} animated={motionDecor} className="shrink-0" />
            </div>
          </div>
          <div className="mt-4 flex items-center gap-2.5">
            <span className={`h-1.5 w-1.5 shrink-0 bg-[var(--rl-accent)] ${motionDecor ? "rhine-breathe" : ""}`} />
            <div className="h-[1px] flex-1 bg-[var(--rl-line-strong)]/60" />
            <span className="shrink-0 font-mono-tech text-[9px] tracking-[0.18em] text-[var(--rl-muted)]">
              SYNC // READY
            </span>
          </div>
        </RhinePanelFrame>
      </motion.div>

      {/* Clean Telemetry KPIs */}
      <motion.div
        initial={motionDecor ? { opacity: 0, y: 10 } : false}
        animate={{ opacity: 1, y: 0 }}
        transition={enterTransition(0.06)}
        className="col-span-12 grid grid-cols-2 gap-4 lg:col-span-4"
      >
        <RhinePanelFrame className="group rl-card-interactive relative flex h-full flex-col justify-between overflow-hidden p-5">
          {/* Arc Precision Dial Gauge */}
          <svg
            viewBox="0 0 80 48"
            aria-hidden="true"
            className="pointer-events-none absolute right-2 bottom-4 h-12 w-20 opacity-45 transition-opacity duration-300 group-hover:opacity-90"
          >
            <path
              d="M 10 42 A 30 30 0 0 1 70 42"
              fill="none"
              stroke="var(--rl-line-strong)"
              strokeWidth="1.2"
              strokeDasharray="2 3"
            />
            <path
              d="M 18 42 A 22 22 0 0 1 56 26"
              fill="none"
              stroke="var(--rl-accent)"
              strokeWidth="1.8"
            />
            <line
              x1="40"
              y1="42"
              x2="58"
              y2="24"
              stroke="var(--rl-accent)"
              strokeWidth="1.4"
              className="origin-[40px_42px] transition-transform duration-500 group-hover:rotate-12"
            />
            <circle cx="40" cy="42" r="2" fill="var(--rl-accent)" />
          </svg>
          <div className="relative z-10 flex items-center justify-between font-mono-tech text-[11px] tracking-wider text-[var(--rl-muted)]">
            <span>ARCHIVED</span>
            <span className="inline-flex h-3 w-3 items-center justify-center font-mono-tech text-xs text-[var(--rl-line-strong)] transition-all duration-300 group-hover:rotate-45 group-hover:text-[var(--rl-accent)]">
              +
            </span>
          </div>
          <div className="relative z-10 my-1 font-mono-tech text-3xl font-light text-[var(--rl-accent)]">
            <RhineRollingDigits value={totalSessions} />{" "}
            <span className="text-xs font-normal text-[var(--rl-ink-2)]">节</span>
          </div>
          <div className="relative z-10 space-y-1.5">
            <div className="font-mono-tech text-xs tabular-nums text-[var(--rl-muted)]">共 {courses.length} 门课程</div>
            <div className="flex h-[2px] w-full items-center gap-1">
              <span className="h-full w-6 bg-[var(--rl-accent)]/75 transition-all duration-300 group-hover:w-12" />
              <span className="h-full flex-1 bg-[var(--rl-line)]" />
            </div>
          </div>
        </RhinePanelFrame>
        <RhinePanelFrame className="group rl-card-interactive relative flex h-full flex-col justify-between overflow-hidden p-5">
          {/* Mini Sector Radar Scanner */}
          <div className="relative z-10 flex items-center justify-between font-mono-tech text-[11px] tracking-wider text-[var(--rl-muted)]">
            <span>PLANNING</span>
            <span className="inline-flex items-center gap-1.5">
              <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
                <circle cx="12" cy="12" r="9.5" fill="none" stroke="var(--rl-line-strong)" strokeWidth="0.9" />
                <circle cx="12" cy="12" r="4.5" fill="none" stroke="var(--rl-line)" strokeWidth="0.7" />
                <path
                  d="M 12 12 L 12 2.5 A 9.5 9.5 0 0 1 20.2 7.2 Z"
                  fill="var(--rl-accent)"
                  fillOpacity="0.45"
                  className="rhine-radar-sweep"
                />
                <circle cx="12" cy="12" r="1.4" fill={hasSavedToken ? "#10b981" : "#f59e0b"} />
              </svg>
            </span>
          </div>
          <div className="relative z-10 my-1 font-mono-tech text-3xl font-light text-[var(--rl-ink)]">
            <RhineRollingDigits value={scheduleCount} />{" "}
            <span className="text-xs font-normal text-[var(--rl-muted)]">项</span>
          </div>
          <div className="relative z-10 space-y-1.5">
            <div className="text-xs text-[var(--rl-muted)]">
              凭证：{hasSavedToken ? "已就绪" : "未配置"}
            </div>
            <div className="h-[2px] w-full bg-[var(--rl-line)]">
              <div
                className="h-full bg-[var(--rl-ink-2)] transition-all duration-300 group-hover:bg-[var(--rl-accent)]"
                style={{ width: `${Math.min(100, Math.max(14, scheduleCount * 12))}%` }}
              />
            </div>
          </div>
        </RhinePanelFrame>
      </motion.div>

      {/* Main Acquisition Console (8 cols) */}
      <motion.div
        initial={motionDecor ? { opacity: 0, y: 12 } : false}
        animate={{ opacity: 1, y: 0 }}
        transition={enterTransition(0.12)}
        className="col-span-12 lg:col-span-8"
      >
        <RhinePanelFrame className="flex h-full flex-col p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--rl-line)] pb-4">
            <div>
              <div className="flex items-center gap-2 font-mono-tech text-[11px] font-medium text-[var(--rl-accent)]">
                <span className={`h-1.5 w-1.5 bg-[var(--rl-accent)] ${motionDecor ? "rhine-breathe" : ""}`} />
                <span>01 // ACQUISITION</span>
              </div>
              <h2 className="mt-0.5 text-base font-bold text-[var(--rl-ink)]">
                课程获取与处理
              </h2>
            </div>
            <div className="flex border border-[var(--rl-line)] bg-[var(--rl-surface-soft)] p-0.5">
              {(
                [
                  ["yanhe", "单节拉流", Globe, "acq_single"],
                  ["batch", "批量队列", ListChecks, "acq_batch"],
                  ["local", "本地直通", FileVideo, "acq_local"],
                ] as const
              ).map(([mode, label, Icon, tipKey]) => {
                const active = sourceMode === mode;
                return (
                  <TechTooltip key={mode} termKey={tipKey}>
                    <button
                      onClick={() => setSourceMode(mode)}
                      className={`relative flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                        active ? "text-[var(--rl-signal-ink)]" : "text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="source-mode-pill"
                          transition={{ duration: 0.22, ease: SERENE_EASE }}
                          className="absolute inset-0 bg-[var(--rl-signal)]"
                        />
                      )}
                      <span className="relative z-10 flex items-center gap-1.5">
                        <Icon className="h-3.5 w-3.5" /> {label}
                      </span>
                    </button>
                  </TechTooltip>
                );
              })}
            </div>
          </div>

          {!hasSavedToken && sourceMode !== "local" && (
            <div className="mt-4 flex items-center justify-between border border-[var(--rl-accent)]/40 bg-[var(--rl-accent-soft)] px-3.5 py-2.5 text-xs text-[var(--rl-ink)]">
              <span>
                尚未配置延河课堂登录凭证，请前往「系统设置」填入一次（本地加密自动保存）。
              </span>
              <button
                onClick={() => setTier("settings")}
                className="bg-[var(--rl-signal)] px-3 py-1 font-semibold text-[var(--rl-signal-ink)] transition-opacity hover:opacity-85"
              >
                前往配置
              </button>
            </div>
          )}

          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={sourceMode}
              initial={motionDecor ? { opacity: 0, y: 6 } : false}
              animate={{ opacity: 1, y: 0 }}
              exit={motionDecor ? { opacity: 0, y: -4 } : undefined}
              transition={{ duration: motionDecor ? 0.16 : 0, ease: SERENE_EASE }}
            >
              {sourceMode === "yanhe" && (
            <div className="mt-5 space-y-3.5">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--rl-ink-2)]">
                  <TechTooltip termKey="yanhe_session_id">
                    视频码 / 课次编号 (session_id)
                  </TechTooltip>
                </label>
                <div className="flex gap-2">
                  <input
                    value={yanheSessionId}
                    onChange={(e) => {
                      setYanheSessionId(extractYanheId(e.target.value, "session"));
                      setYanheInspectInfo(null);
                    }}
                    placeholder="输入视频码（如 957387）或直接粘贴回放网页链接"
                    className="flex-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 font-mono-tech text-sm text-[var(--rl-ink)] transition-colors focus:border-[var(--rl-accent)] focus:outline-none"
                  />
                  <button
                    onClick={handleInspectYanhe}
                    className="flex shrink-0 items-center gap-1.5 border border-[var(--rl-line)] bg-[var(--rl-surface-soft)] px-4 py-2 text-xs font-semibold text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)]"
                  >
                    <ShieldCheck className="h-4 w-4 text-[var(--rl-accent)]" /> 校验课次
                  </button>
                </div>
              </div>

              {renderOptionalImportDropdown("导入老师课件（可选，跳过视频抽帧）", "导入本地逐字稿（可选，免重复转写）")}
            </div>
          )}

          {sourceMode === "batch" && (
            <div className="mt-5 space-y-3.5">
              <div className="flex gap-2 text-xs">
                <button
                  onClick={() => setBatchSubMode("course")}
                  className={`border px-3.5 py-1.5 font-semibold transition-colors ${
                    batchSubMode === "course"
                      ? "border-[var(--rl-signal)] bg-[var(--rl-signal)] text-[var(--rl-signal-ink)]"
                      : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
                  }`}
                >
                  按课程码拉取
                </button>
                <button
                  onClick={() => setBatchSubMode("ids")}
                  className={`border px-3.5 py-1.5 font-semibold transition-colors ${
                    batchSubMode === "ids"
                      ? "border-[var(--rl-signal)] bg-[var(--rl-signal)] text-[var(--rl-signal-ink)]"
                      : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
                  }`}
                >
                  多行视频码批量导入
                </button>
              </div>

              {batchSubMode === "course" ? (
                <>
                  <div className="text-[11px] text-[var(--rl-muted)]">
                    输入课程主页链接或课程码 (course_id)
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={courseIdInput}
                      onChange={(e) => setCourseIdInput(extractYanheId(e.target.value, "course"))}
                      placeholder="输入课程码（如 25103）或直接粘贴课程主页链接"
                      className="flex-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 font-mono-tech text-sm text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
                    />
                    <button
                      onClick={handleInspectCourse}
                      className="border border-[var(--rl-line)] bg-[var(--rl-surface-soft)] px-4 py-2 text-xs font-semibold text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)]"
                    >
                      读取课次
                    </button>
                  </div>
                  {courseSessions.length > 0 && (
                    <div className="max-h-36 space-y-1 overflow-y-auto border border-[var(--rl-line)] bg-[var(--rl-field)] p-2">
                      {courseSessions.map((s) => {
                        const checked = selectedBatchIds.includes(s.session_id);
                        const archived = isSessionArchived(batchCourseName, s.title, s.session_id);
                        return (
                          <div
                            key={s.session_id}
                            onClick={() =>
                              setSelectedBatchIds((prev) =>
                                checked
                                  ? prev.filter((id) => id !== s.session_id)
                                  : [...prev, s.session_id]
                              )
                            }
                            className="flex cursor-pointer items-center justify-between px-2.5 py-1.5 text-xs transition-colors hover:bg-[var(--rl-surface-soft)]"
                          >
                            <span className="flex items-center gap-2 text-[var(--rl-ink)]">
                              <RhineCheckbox checked={checked} />
                              <span>{s.title}</span>
                              {archived && (
                                <span className="border border-[var(--rl-line-strong)] bg-[var(--rl-surface-soft)] px-1.5 py-0 font-mono-tech text-[10px] text-[var(--rl-muted)]">
                                  已归档
                                </span>
                              )}
                            </span>
                            <span className="font-mono-tech text-[11px] text-[var(--rl-muted)]">
                              #{s.session_id}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              ) : (
                <textarea
                  rows={4}
                  value={rawSessionIdsText}
                  onChange={(e) => setRawSessionIdsText(e.target.value)}
                  placeholder="每行或用逗号输入多个 session_id（如 957387, 957535）"
                  className="w-full border border-[var(--rl-line)] bg-[var(--rl-field)] p-3 font-mono-tech text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
                />
              )}
            </div>
          )}

          {sourceMode === "local" && (
            <div className="mt-5 space-y-3.5">
              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--rl-muted)]">
                    归属课程文件夹（可选已有或新建）
                  </label>
                  <input
                    list="local-course-options"
                    value={localCourseName}
                    onChange={(e) => setLocalCourseName(e.target.value)}
                    placeholder="输入或选择课程名"
                    className="w-full border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
                  />
                  <datalist id="local-course-options">
                    {courses.map((c: any) => (
                      <option key={c.course_name} value={c.course_name} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--rl-muted)]">
                    课次名称
                  </label>
                  <input
                    value={localSessionLabel}
                    onChange={(e) => setLocalSessionLabel(e.target.value)}
                    placeholder="如：第14周 星期三"
                    className="w-full border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--rl-ink-2)]">
                  课程录播文件 (MP4 / MKV / MOV)
                </label>
                <div className="flex gap-2">
                  <input
                    value={videoPath}
                    onChange={(e) => setVideoPath(e.target.value)}
                    placeholder="选择或粘贴本地视频文件路径..."
                    className="flex-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 font-mono-tech text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
                  />
                  <button
                    onClick={async () => {
                      const picked = await window.yanheDesktop?.pickFile([
                        { name: "Video", extensions: ["mp4", "mkv", "mov"] },
                      ]);
                      if (picked) setVideoPath(picked);
                    }}
                    className="border border-[var(--rl-line)] bg-[var(--rl-surface-soft)] px-3.5 py-2 text-xs font-semibold text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)]"
                  >
                    选择
                  </button>
                </div>
              </div>
              {renderOptionalImportDropdown("本地课件（可选，跳过视频抽帧）", "本地逐字稿（可选，免重复转写）")}
            </div>
          )}
            </motion.div>
          </AnimatePresence>

          <div className="mt-4 flex flex-wrap items-center gap-3.5 border border-[var(--rl-line)] bg-[var(--rl-surface-soft)]/60 px-3.5 py-2 text-xs">
            {!pipelineOptions.transcribeAsr && pipelineOptions.generateNotes && (
              <div className="order-last w-full border-t border-[var(--rl-warn-line)] pt-1.5 font-mono-tech text-[11px] text-[var(--rl-warn)]">
                NOTE // 未勾选语音转写，将仅基于 PPT 画面文字整理笔记（不含老师口述讲解）
              </div>
            )}
            <TechTooltip termKey="pipeline_steps" indicator>
              <span className="font-mono-tech text-[11px] font-semibold text-[var(--rl-muted)]">
                本次启用流程:
              </span>
            </TechTooltip>
            {(
              [
                ["extractSlides", "PPT 提取"],
                ["transcribeAsr", "语音转写"],
                ["aiProofread", "AI 校对"],
                ["generateNotes", "智能笔记"],
              ] as const
            ).map(([key, label]) => (
              <RhineCheckbox
                key={key}
                checked={pipelineOptions[key]}
                onChange={() =>
                  setPipelineOptions((prev) => ({ ...prev, [key]: !prev[key] }))
                }
                label={<span className="text-xs text-[var(--rl-ink)]">{label}</span>}
              />
            ))}
            {onUpdateNoteOptions && (
              <div
                className={`ml-auto flex flex-wrap items-center gap-2 transition-opacity ${
                  pipelineOptions.generateNotes ? "opacity-100" : "opacity-45"
                }`}
              >
                <span className="font-mono-tech text-[11px] font-semibold text-[var(--rl-muted)]">
                  笔记:
                </span>
                <TechTooltip compact label="素材侧重：口述为主适合靠老师讲案例的课；课件为主适合公式图表极密的课">
                  <RhineSelect
                    value={noteSourceFocus}
                    onChange={(val) => onUpdateNoteOptions({ noteSourceFocus: val })}
                    options={[
                      { value: "balanced", label: "素材均衡" },
                      { value: "speech", label: "口述为主" },
                      { value: "slides", label: "课件为主" },
                    ]}
                    className="w-28"
                    menuClassName="right-0 left-auto"
                  />
                </TechTooltip>
                <TechTooltip compact label="笔记风格：实时同步到系统设置">
                  <RhineSelect
                    value={notePreset}
                    onChange={(val) => onUpdateNoteOptions({ notePreset: val })}
                    options={[
                      { value: "detailed", label: "详尽实录" },
                      { value: "exam", label: "考前提纲" },
                      { value: "formula", label: "公式推导" },
                      { value: "code", label: "实验代码" },
                    ]}
                    className="w-28"
                    menuClassName="right-0 left-auto"
                  />
                </TechTooltip>
              </div>
            )}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-[var(--rl-muted)]">
              {sourceMode === "batch"
                ? `已选 ${batchSubMode === "course" ? selectedBatchIds.length : parsedManualIds.length} 节课程`
                : ""}
            </span>
            <div className="flex items-center gap-3">
              {pendingJobsCount > 0 && (
                <div className="flex items-center gap-2 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1 font-mono-tech text-[11px] text-[var(--rl-accent)]">
                  <span>QUEUE // 排队中 {pendingJobsCount} 项</span>
                  {onClearPendingJobs && (
                    <button
                      type="button"
                      onClick={onClearPendingJobs}
                      className="text-[var(--rl-muted)] underline hover:text-[var(--rl-danger)]"
                    >
                      清空
                    </button>
                  )}
                </div>
              )}
              <button
                onClick={handleRunPipeline}
                disabled={
                  sourceMode === "batch"
                    ? batchSubMode === "course"
                      ? selectedBatchIds.length === 0
                      : parsedManualIds.length === 0
                    : sourceMode === "yanhe"
                      ? !yanheSessionId.trim()
                      : !videoPath.trim() && !localSlidesPath.trim()
                }
                className="rhine-chamfer-sm rhine-cta-sheen flex items-center gap-2 bg-[var(--rl-signal)] px-6 py-2.5 font-mono-tech text-xs font-semibold text-[var(--rl-signal-ink)] transition-colors hover:bg-[var(--rl-accent)] disabled:opacity-45"
              >
                <Play className="h-4 w-4 fill-current" />
                {running
                  ? "加入排队队列"
                  : sourceMode === "batch"
                    ? "提交批量队列"
                    : sourceMode === "yanhe"
                      ? "拉流并执行处理"
                      : "执行本地处理"}
              </button>
            </div>
          </div>

          {statusBanner && (
            <div className="mt-4 border border-[var(--rl-accent)]/45 bg-[var(--rl-accent-soft)] px-3.5 py-2 text-xs text-[var(--rl-ink)]">
              {statusBanner}
            </div>
          )}

          {progress && (
            <>
              <TelemetryProgressPanel
                progress={progress}
                history={progressHistory}
                running={running}
                taskStartedAt={taskStartedAt}
                pipelineOptions={pipelineOptions}
                sourceMode={sourceMode}
              />
              {running && (
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 text-xs">
                  <span className="font-mono-tech text-[11px] text-[var(--rl-muted)]">
                    {(sourceMode === "batch" || (progress.item_total ?? 0) > 1)
                      ? `QUEUE // 预取并发流水线 · ${batchPaused ? "已暂停" : batchCancelling ? "中止中..." : "运行中"}`
                      : `TASK // 后台流水线 · ${batchCancelling ? "正在终止..." : "运行中"}`}
                    {batchActionErr ? <span className="ml-2 text-[var(--rl-danger)]">{batchActionErr}</span> : null}
                  </span>
                  <div className="flex items-center gap-2">
                    {(sourceMode === "batch" || (progress.item_total ?? 0) > 1) && (
                      <button
                        type="button"
                        disabled={batchCancelling}
                        onClick={async () => {
                          setBatchActionErr(null);
                          const ep = batchPaused ? "/api/batch/resume" : "/api/batch/pause";
                          try {
                            const r = await fetch(`${engineUrl}${ep}`, { method: "POST" });
                            if (r.ok) {
                              setBatchPaused(!batchPaused);
                            } else {
                              setBatchActionErr("队列状态切换失败，请重试");
                            }
                          } catch {
                            setBatchActionErr("无法连接引擎，操作未生效");
                          }
                        }}
                        className="border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--rl-ink)] hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)] disabled:opacity-50"
                      >
                        {batchPaused ? "继续队列" : "暂停队列"}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={batchCancelling}
                      onClick={async () => {
                        setBatchActionErr(null);
                        setBatchCancelling(true);
                        try {
                          const r = await fetch(`${engineUrl}/api/task/cancel`, { method: "POST" });
                          if (!r.ok) {
                            setBatchCancelling(false);
                            setBatchActionErr("终止请求被拒绝，请重试");
                          }
                        } catch {
                          setBatchCancelling(false);
                          setBatchActionErr("无法连接引擎，终止失败");
                        }
                      }}
                      className="border border-[var(--rl-danger-line)] bg-[var(--rl-danger-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--rl-danger)] hover:bg-[var(--rl-danger)] hover:text-[var(--rl-danger-ink)] disabled:opacity-50"
                    >
                      {batchCancelling ? "正在终止..." : "终止任务"}
                    </button>
                  </div>
                </div>
              )}
              {running && pendingJobsCount > 0 && (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border border-[var(--rl-accent)]/40 bg-[var(--rl-accent-soft)]/50 px-3 py-1.5 text-xs">
                  <span className="truncate font-mono-tech text-[11px] text-[var(--rl-accent)]">
                    QUEUE // 待接力队列 ({pendingJobsCount})：{pendingJobLabels.join(" → ")}
                  </span>
                  {onClearPendingJobs && (
                    <button
                      type="button"
                      onClick={onClearPendingJobs}
                      className="shrink-0 border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] px-2 py-0.5 text-[10px] text-[var(--rl-ink-2)] hover:border-[var(--rl-danger-line)] hover:text-[var(--rl-danger)]"
                    >
                      清空队列
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </RhinePanelFrame>
      </motion.div>

      {/* Right Column: Clean Recent Courses Quick-Jump (4 cols) */}
      <motion.div
        initial={motionDecor ? { opacity: 0, y: 14 } : false}
        animate={{ opacity: 1, y: 0 }}
        transition={enterTransition(0.18)}
        className="col-span-12 lg:col-span-4"
      >
        <RhinePanelFrame className="flex h-full flex-col p-6">
          <div className="flex items-center justify-between border-b border-[var(--rl-line)] pb-3.5">
            <div>
              <div className="flex items-center gap-2 font-mono-tech text-[11px] font-medium text-[var(--rl-accent)]">
                <span className={`h-1.5 w-1.5 bg-[var(--rl-accent)] ${motionDecor ? "rhine-breathe" : ""}`} />
                <span>02 // RECENT</span>
              </div>
              <h2 className="mt-0.5 text-base font-bold text-[var(--rl-ink)]">最近课程档案</h2>
            </div>
            <button
              onClick={() => setTier("courses")}
              className="font-mono-tech text-xs font-medium text-[var(--rl-accent)] transition-colors hover:text-[var(--rl-ink)]"
            >
              全部 →
            </button>
          </div>
          <div className="mt-3.5 space-y-3">
            {recentCourses.length === 0 ? (
              <div className="py-8 text-center text-xs text-[var(--rl-muted)]">暂无课程档案</div>
            ) : (
              recentCourses.map((c, idx) => (
                <div key={c.path || idx} className="border border-[var(--rl-line)] bg-[var(--rl-field)] p-3">
                  <div className="text-sm font-bold text-[var(--rl-ink)]">{c.course_name}</div>
                  <div className="mt-2 space-y-1.5">
                    {c.recentSessions.map((s: any, sIdx: number) => (
                      <button
                        key={sIdx}
                        onClick={() => onOpenSession(s.path)}
                        className="flex w-full items-center justify-between border border-[var(--rl-line)] bg-[var(--rl-surface)] px-2.5 py-1.5 text-left text-xs transition-colors hover:border-[var(--rl-accent)]"
                      >
                        <span className="truncate font-medium text-[var(--rl-ink-2)]">
                          {s.meta?.primary_title || s.label}
                        </span>
                        <span className="ml-2 shrink-0 font-mono-tech text-[11px] font-semibold text-[var(--rl-accent)]">
                          进入 →
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </RhinePanelFrame>
      </motion.div>
    </div>
  );
};
