import React, { useEffect, useRef, useState } from "react";
import { RhinePanelFrame } from "../RhineDecorations";
import { TechTooltip } from "../TechTooltip";

import type { ScrollSyncTarget, SessionDetail } from "../WorkbenchView";

interface TranscriptPanelProps {
  sessionKey?: string;
  segments: Array<{ start?: number; start_sec?: number; end?: number; text: string; para?: number }>;
  slides?: SessionDetail["slides"];
  hasVideo: boolean;
  currentTime: number;
  linkedTimeSec: number;
  syncPulse: number;
  syncScroll?: boolean;
  scrollSyncTarget?: ScrollSyncTarget | null;
  totalDurationSec?: number;
  onPanelScrollSync?: (
    source: "slides" | "editor" | "transcript",
    timeSec: number,
    slideIndex: number | null,
    ratio: number
  ) => void;
  onClaimScrollOwner?: (source: "slides" | "editor" | "transcript") => void;
  seekTo: (sec: number) => void;
  onReproofTranscript: () => Promise<void>;
  onExportSrt: () => void;
  renderHeader: (extra?: React.ReactNode) => React.ReactNode;
}

export const TranscriptPanel: React.FC<TranscriptPanelProps> = ({
  sessionKey,
  segments,
  slides = [],
  hasVideo,
  currentTime,
  linkedTimeSec,
  syncPulse,
  syncScroll = false,
  scrollSyncTarget = null,
  totalDurationSec = 0,
  onPanelScrollSync,
  onClaimScrollOwner,
  seekTo,
  onReproofTranscript,
  onExportSrt,
  renderHeader,
}) => {
  const [transcriptQuery, setTranscriptQuery] = useState("");
  const [reproofBusy, setReproofBusy] = useState(false);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  const ignoreScrollUntilRef = useRef(0);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setTranscriptQuery("");
    if (listScrollRef.current) {
      listScrollRef.current.scrollTop = 0;
    }
  }, [sessionKey]);

  const filteredSegments = segments.filter((seg) =>
    !transcriptQuery.trim()
      ? true
      : (seg.text || "").toLowerCase().includes(transcriptQuery.trim().toLowerCase())
  );

  const findClosestIndex = (targetSec: number) => {
    if (filteredSegments.length === 0) return -1;
    let bestIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < filteredSegments.length; i++) {
      const st = Number(filteredSegments[i].start ?? filteredSegments[i].start_sec ?? 0);
      const en = Number(filteredSegments[i].end ?? st + 4);
      if (targetSec >= st && targetSec <= en) {
        return i;
      }
      const diff = Math.abs(st - targetSec);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  const scrollContainerToItem = (idx: number, smooth = true) => {
    const container = listScrollRef.current;
    const el = itemRefs.current[idx];
    if (!container || !el) return false;
    const cRect = container.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    const topPad = Math.min(120, Math.max(40, container.clientHeight * 0.22));
    const targetTop = Math.max(0, container.scrollTop + (eRect.top - cRect.top) - topPad);
    if (!smooth && Math.abs(targetTop - container.scrollTop) < 28) return false;
    container.scrollTo({ top: targetTop, behavior: "smooth" });
    return true;
  };

  useEffect(() => {
    if (syncPulse <= 0) return;
    ignoreScrollUntilRef.current = Date.now() + 900;
    const idx = findClosestIndex(linkedTimeSec);
    if (idx >= 0) {
      scrollContainerToItem(idx, true);
    }
  }, [syncPulse, linkedTimeSec]);

  useEffect(() => {
    if (!syncScroll || !scrollSyncTarget || scrollSyncTarget.source === "transcript") return;
    if (filteredSegments.length === 0) return;

    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    const idx =
      scrollSyncTarget.timeSec > 0
        ? findClosestIndex(scrollSyncTarget.timeSec)
        : Math.min(
            filteredSegments.length - 1,
            Math.max(0, Math.round(scrollSyncTarget.ratio * (filteredSegments.length - 1)))
          );
    if (idx >= 0) {
      if (scrollContainerToItem(idx, false)) {
        ignoreScrollUntilRef.current = Date.now() + 1200;
      }
    }
  }, [syncScroll, scrollSyncTarget]);

  const claimTranscriptScroll = () => {
    ignoreScrollUntilRef.current = 0;
    onClaimScrollOwner?.("transcript");
  };

  const handleTranscriptScroll = () => {
    if (!syncScroll || !onPanelScrollSync) return;
    if (Date.now() < ignoreScrollUntilRef.current) return;
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      const container = listScrollRef.current;
      if (!container || filteredSegments.length === 0) return;
      const rect = container.getBoundingClientRect();
      const midY = rect.top + Math.min(140, Math.max(56, rect.height * 0.22));

      let lo = 0;
      let hi = filteredSegments.length - 1;
      let bestIdx = 0;
      let bestDist = Infinity;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const el = itemRefs.current[mid];
        if (!el) break;
        const bRect = el.getBoundingClientRect();
        const itemCenter = bRect.top + bRect.height / 2;
        const dist = Math.abs(itemCenter - midY);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = mid;
        }
        if (itemCenter < midY) {
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      const seg = filteredSegments[bestIdx];
      const st = Number(seg?.start ?? seg?.start_sec ?? 0);
      const ratio =
        totalDurationSec > 0
          ? Math.min(1, Math.max(0, st / totalDurationSec))
          : filteredSegments.length > 1
            ? bestIdx / (filteredSegments.length - 1)
            : 0;
      const slIdx = slides.findIndex((sl) =>
        (sl.segments ?? []).some((s) => st >= s.start_sec - 1 && st <= s.end_sec + 1)
      );
      onPanelScrollSync("transcript", st, slIdx >= 0 ? slIdx + 1 : null, ratio);
    }, 60);
  };

  const handleReproofClick = async () => {
    if (reproofBusy) return;
    setReproofBusy(true);
    try {
      await onReproofTranscript();
    } finally {
      setReproofBusy(false);
    }
  };

  return (
    <RhinePanelFrame className="flex h-full min-h-0 flex-col p-4">
      {renderHeader(
        <div className="flex items-center gap-2.5">
          <TechTooltip termKey="transcript_reproof">
            <button
              onClick={() => void handleReproofClick()}
              disabled={reproofBusy}
              className="font-mono-tech text-[11px] text-[var(--rl-muted)] transition-colors hover:text-[var(--rl-accent)] disabled:cursor-wait disabled:opacity-60"
            >
              {reproofBusy ? "AI 校对中..." : "重新 AI 校对"}
            </button>
          </TechTooltip>
          <TechTooltip compact label="导出带时间戳的 SRT 字幕文件">
            <button
              onClick={onExportSrt}
              className="font-mono-tech text-[11px] text-[var(--rl-muted)] transition-colors hover:text-[var(--rl-accent)]"
            >
              导出 SRT
            </button>
          </TechTooltip>
        </div>
      )}
      <div className="mb-2 flex items-center gap-2">
        <input
          value={transcriptQuery}
          onChange={(e) => setTranscriptQuery(e.target.value)}
          placeholder="搜索逐字稿关键词（点击命中句跳转时间戳）..."
          className="w-full border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1.5 text-[13px] text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
        />
        {transcriptQuery && (
          <button
            onClick={() => setTranscriptQuery("")}
            className="shrink-0 border border-[var(--rl-line)] px-2 py-1 text-[11px] text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
          >
            清除
          </button>
        )}
      </div>
      <div
        ref={listScrollRef}
        onWheel={claimTranscriptScroll}
        onPointerDown={claimTranscriptScroll}
        onTouchStart={claimTranscriptScroll}
        onScroll={handleTranscriptScroll}
        className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1 text-[13.5px] leading-[1.7]"
      >
        {filteredSegments.length > 0 ? (
          filteredSegments.map((seg, i, arr) => {
            const st = Number(seg.start ?? seg.start_sec ?? 0);
            const en = Number(seg.end ?? st + 4);
            const effectiveTime = hasVideo ? currentTime : linkedTimeSec;
            const active =
              (hasVideo || syncPulse > 0) && effectiveTime >= st && effectiveTime <= en;
            const mm = String(Math.floor(st / 60)).padStart(2, "0");
            const ss = String(Math.floor(st % 60)).padStart(2, "0");
            const newParagraph = i > 0 && seg.para !== undefined && arr[i - 1]?.para !== seg.para;
            return (
              <button
                key={i}
                ref={(el) => {
                  itemRefs.current[i] = el;
                }}
                onClick={() => seekTo(st)}
                className={`block w-full border-l-2 px-3 py-1.5 text-left transition-colors ${newParagraph ? "mt-2.5 " : ""}${
                  active
                    ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] text-[var(--rl-ink)]"
                    : "border-transparent text-[var(--rl-ink-2)] hover:border-[var(--rl-line-strong)] hover:bg-[var(--rl-surface-soft)]/70"
                }`}
              >
                <span className="mr-2 font-mono-tech text-[11px] tabular-nums text-[var(--rl-muted)]">
                  [{mm}:{ss}]
                </span>
                {seg.text}
              </button>
            );
          })
        ) : (
          <div className="py-12 text-center text-[var(--rl-muted)]">暂无逐字稿</div>
        )}
      </div>
    </RhinePanelFrame>
  );
};
