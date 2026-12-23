import React, { useEffect, useState } from "react";
import { Check } from "lucide-react";
import type { PipelineStepOptions, SourceMode } from "../store/useStudioStore";
import { TechTooltip } from "./TechTooltip";

export interface TelemetryEvent {
  stage: string;
  percent: number;
  message: string;
  elapsed_sec?: number;
  cache_hit?: boolean;
  timestampMs?: number;
  item_percent?: number;
  item_index?: number;
  item_total?: number;
  item_label?: string;
  item_completed?: boolean;
  completed_session_id?: string;
  prefetch_index?: number;
  prefetch_total?: number;
  prefetch_label?: string;
  prefetch_percent?: number;
  prefetch_message?: string;
}

interface TelemetryProgressPanelProps {
  progress: TelemetryEvent;
  history: TelemetryEvent[];
  running: boolean;
  taskStartedAt: number | null;
  pipelineOptions?: PipelineStepOptions;
  sourceMode?: SourceMode;
}

const PIPELINE_STEPS = [
  { id: "prepare", code: "01", label: "拉流准备", stages: ["prepare", "download", "local", "queued", "fetch", "init"] },
  { id: "slides", code: "02", label: "PPT 提取", stages: ["slides", "hotwords"] },
  { id: "asr", code: "03", label: "语音转写", stages: ["asr"] },
  { id: "cleanup", code: "04", label: "AI 校对", stages: ["asr_cleanup"] },
  { id: "notes", code: "05", label: "智能笔记", stages: ["notes"] },
  { id: "done", code: "06", label: "归档完成", stages: ["export", "done"] },
];

function resolveStepIndex(
  steps: typeof PIPELINE_STEPS,
  stage: string,
  percent: number
): number {
  const s = stage.toLowerCase();
  const idx = steps.findIndex((step) => step.stages.includes(s));
  if (idx !== -1) return idx;
  if (steps.length <= 1) return 0;
  return Math.min(steps.length - 1, Math.floor((Math.max(0, percent) / 100) * steps.length));
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${m}m${rem.toString().padStart(2, "0")}s` : `${rem}s`;
}

function formatClock(ms?: number): string {
  if (!ms) return "--:--:--";
  const d = new Date(ms);
  return d.toTimeString().slice(0, 8);
}

export const TelemetryProgressPanel: React.FC<TelemetryProgressPanelProps> = ({
  progress,
  history,
  running,
  taskStartedAt,
  pipelineOptions,
  sourceMode,
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  const visibleSteps = PIPELINE_STEPS.filter((step) => {
    if (!pipelineOptions) return true;
    if (step.id === "slides") return pipelineOptions.extractSlides;
    if (step.id === "asr") return pipelineOptions.transcribeAsr;
    if (step.id === "cleanup") return pipelineOptions.aiProofread;
    if (step.id === "notes") return pipelineOptions.generateNotes;
    return true;
  }).map((step, i) => ({
    ...step,
    code: String(i + 1).padStart(2, "0"),
    label: step.id === "prepare" && sourceMode === "local" ? "本地准备" : step.label,
  }));

  const isError = progress.stage === "error";
  const isSkipped = progress.stage === "batch_skip";
  const isDone = progress.stage === "done" || (!running && progress.percent >= 100);
  const isBatchMode = Boolean(progress.item_total && progress.item_total > 1 && !isDone);
  const displayPercent =
    isBatchMode && typeof progress.item_percent === "number"
      ? progress.item_percent
      : progress.percent;

  const activeIdx = isDone
    ? visibleSteps.length
    : resolveStepIndex(visibleSteps, progress.stage, displayPercent);

  const clientElapsed = taskStartedAt ? Math.max(0, Math.floor((nowMs - taskStartedAt) / 1000)) : 0;
  const elapsed = Math.max(Math.floor(progress.elapsed_sec ?? 0), running ? clientElapsed : 0);
  const lastBeatSec = progress.timestampMs ? Math.max(0, Math.floor((nowMs - progress.timestampMs) / 1000)) : 0;

  let etaLabel = "";
  if (running && progress.percent > 4 && progress.percent < 100 && elapsed > 2) {
    const rate = progress.percent / elapsed;
    const etaSec = Math.max(1, Math.round((100 - progress.percent) / rate));
    etaLabel = `ETA ${formatDuration(etaSec)}`;
  }

  const motionDecor =
    typeof document === "undefined" || document.documentElement.dataset.motionDecor !== "false";

  return (
    <div className="mt-4 border border-[var(--rl-line)] bg-[var(--rl-field)] p-4">
      {/* Top Telemetry Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rl-line)] pb-2.5">
        <div className="flex items-center gap-2 font-mono-tech text-[11px]">
          <span
            className={`inline-block h-2 w-2 ${
              isError
                ? "bg-[var(--rl-danger)]"
                : isSkipped
                  ? "bg-[var(--rl-warn)]"
                  : isDone
                    ? "bg-[var(--rl-ok)]"
                    : `bg-[var(--rl-accent)] ${motionDecor ? "rhine-breathe" : ""}`
            }`}
          />
          <span className="font-semibold tracking-wider text-[var(--rl-accent)]">
            {isError ? "PIPELINE FAULT" : isSkipped ? "BATCH // SKIPPED" : isDone ? "PIPELINE COMPLETE" : "TELEMETRY // LIVE"}
          </span>
          <span
            className={`border px-1.5 py-0.5 text-[10px] ${
              isSkipped
                ? "border-[var(--rl-warn-line)] bg-[var(--rl-warn-soft)] font-semibold text-[var(--rl-warn)]"
                : "border-[var(--rl-line)] bg-[var(--rl-panel)] text-[var(--rl-ink-2)]"
            }`}
          >
            {isSkipped ? "已跳过异常课次" : progress.stage.toUpperCase()}
          </span>
          {progress.cache_hit && (
            <span className="border border-[var(--rl-accent)]/40 bg-[var(--rl-accent-soft)] px-1.5 py-0.5 text-[10px] text-[var(--rl-accent)]">
              CACHE HIT
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 font-mono-tech text-xs">
          {isBatchMode &&
            typeof progress.prefetch_index === "number" &&
            progress.prefetch_index > (progress.item_index ?? 1) && (
              <TechTooltip compact label={progress.prefetch_label || progress.prefetch_message || "后台预下载下一节"}>
                <span className="border border-[var(--rl-line)] bg-[var(--rl-surface)] px-2 py-0.5 text-[10px] text-[var(--rl-muted)]">
                  PREFETCH // {progress.prefetch_index}/{progress.prefetch_total ?? progress.item_total} · {(progress.prefetch_percent ?? 0).toFixed(0)}%
                </span>
              </TechTooltip>
            )}
          {running && (
            <span className="text-[11px] text-[var(--rl-muted)]">
              心跳 {lastBeatSec}s 前
            </span>
          )}
          <span className="text-sm font-semibold tabular-nums text-[var(--rl-ink)]">
            {displayPercent.toFixed(1)}%
          </span>
        </div>
      </div>

      {/* Dynamic Pipeline Stepper */}
      <div
        className="mt-3 grid gap-1.5"
        style={{ gridTemplateColumns: `repeat(${Math.max(1, visibleSteps.length)}, minmax(0, 1fr))` }}
      >
        {visibleSteps.map((step, idx) => {
          const completed = idx < activeIdx || isDone;
          const current = idx === activeIdx && !isDone && !isError;
          return (
            <div
              key={step.id}
              className={`border px-2 py-1.5 transition-colors ${
                current
                  ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)]"
                  : completed
                    ? "border-[var(--rl-line-strong)] bg-[var(--rl-panel)]"
                    : "border-[var(--rl-line)] bg-transparent opacity-55"
              }`}
            >
              <div className="flex items-center justify-between font-mono-tech text-[10px]">
                <span className={current ? "font-semibold text-[var(--rl-accent)]" : "text-[var(--rl-muted)]"}>
                  {step.code}
                </span>
                <span className={`inline-flex items-center ${completed ? "text-[var(--rl-ok)]" : current ? "text-[var(--rl-accent)]" : "text-[var(--rl-muted)]"}`}>
                  {completed ? (
                    <Check className="h-3 w-3" />
                  ) : current ? (
                    <span className="h-1.5 w-1.5 rounded-full bg-[var(--rl-accent)]" />
                  ) : (
                    <span className="h-1 w-1 rounded-full bg-[var(--rl-line-strong)]" />
                  )}
                </span>
              </div>
              <div
                className={`mt-0.5 truncate text-[11px] font-medium ${
                  current ? "text-[var(--rl-ink)]" : completed ? "text-[var(--rl-ink-2)]" : "text-[var(--rl-muted)]"
                }`}
              >
                {step.label}
              </div>
            </div>
          );
        })}
      </div>

      {isBatchMode && (
        <div className="mt-3 space-y-1 border border-[var(--rl-line)] bg-[var(--rl-panel)]/60 px-2.5 py-1.5">
          <div className="flex items-center justify-between font-mono-tech text-[11px] tabular-nums text-[var(--rl-muted)]">
            <span className="truncate">
              批量总队列 · 第 {progress.item_index}/{progress.item_total} 节
              {progress.item_label ? `（${progress.item_label}）` : ""}
            </span>
            <span className="shrink-0 tabular-nums text-[var(--rl-ink-2)]">
              总进度 {progress.percent.toFixed(1)}%
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden bg-[var(--rl-panel)]">
            <div
              className="h-full bg-[var(--rl-accent)]/75 transition-all duration-500 ease-out"
              style={{ width: `${Math.min(100, Math.max(2, progress.percent))}%` }}
            />
          </div>
        </div>
      )}

      {/* Sleek Rhine Telemetry Progress Bar */}
      <div className="relative mt-3 h-2 w-full overflow-hidden border border-[var(--rl-line)] bg-[var(--rl-panel)]">
        <div
          className={`relative h-full transition-all duration-500 ease-out ${
            isError
              ? "bg-[var(--rl-danger)]"
              : isDone
                ? "bg-[var(--rl-ok)]"
                : "bg-[var(--rl-accent)]"
          }`}
          style={{ width: `${Math.min(100, Math.max(running ? 2 : 0, displayPercent))}%` }}
        >
          {running && !isDone && !isError && motionDecor && (
            <div className="rhine-telemetry-sweep-overlay" />
          )}
        </div>
      </div>

      {/* Current Status + Live Ticking Clock */}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex min-w-0 items-center gap-2 text-[var(--rl-ink-2)]">
          {running && !isDone && !isError && (
            <span className="inline-flex h-3 items-end gap-0.5">
              <span className={`w-0.5 bg-[var(--rl-accent)] ${motionDecor ? "rhine-eq-bar" : "h-2"}`} />
              <span className={`w-0.5 bg-[var(--rl-accent)] ${motionDecor ? "rhine-eq-bar" : "h-3"}`} style={{ animationDelay: "0.18s" }} />
              <span className={`w-0.5 bg-[var(--rl-accent)] ${motionDecor ? "rhine-eq-bar" : "h-1.5"}`} style={{ animationDelay: "0.36s" }} />
            </span>
          )}
          <span className="truncate font-medium text-[var(--rl-ink)]">{progress.message}</span>
          {running && !isDone && !isError && lastBeatSec >= 3 && (
            <span className="shrink-0 font-mono-tech text-[10.5px] text-[var(--rl-accent)]">
              · 后台运算中 ({lastBeatSec}s)
            </span>
          )}
        </div>

        <div className="font-mono-tech flex shrink-0 items-center gap-2 text-[11px] tabular-nums text-[var(--rl-muted)]">
          {elapsed > 0 && <span>已用 {formatDuration(elapsed)}</span>}
          {etaLabel && (
            <>
              <span>·</span>
              <span className="text-[var(--rl-ink-2)]">{etaLabel}</span>
            </>
          )}
        </div>
      </div>

      {/* Recent Telemetry Trail (Last 4 events) */}
      {history.length > 1 && (
        <div className="mt-3 border-t border-[var(--rl-line)] pt-2">
          <div className="space-y-1 font-mono-tech text-[10.5px] text-[var(--rl-muted)]">
            {history.slice(-4).map((item, idx, arr) => {
              const isLatest = idx === arr.length - 1;
              return (
                <div
                  key={`${item.timestampMs ?? idx}-${item.stage}-${idx}`}
                  className={`flex items-center gap-2 truncate ${
                    isLatest ? "text-[var(--rl-ink-2)]" : "opacity-75"
                  }`}
                >
                  <span className="shrink-0 text-[10px]">[{formatClock(item.timestampMs)}]</span>
                  <span
                    className={`w-16 shrink-0 truncate uppercase ${
                      item.stage === "batch_skip" ? "font-semibold text-[var(--rl-warn)]" : "text-[var(--rl-accent)]"
                    }`}
                  >
                    {item.stage === "batch_skip" ? "已跳过" : item.stage}
                  </span>
                  <span className="truncate">{item.message}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
