import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronLeft, ChevronRight, Columns2, Eraser, Film, FolderUp, Highlighter, Maximize2, Move, PenTool, RotateCcw, Rows3, Trash2, X, ZoomIn, ZoomOut } from "lucide-react";
import { RhinePanelFrame } from "../RhineDecorations";
import { TechTooltip } from "../TechTooltip";
import type { ScrollSyncTarget, SessionDetail } from "../WorkbenchView";

interface SlidePreviewPanelProps {
  engineUrl: string;
  sessionDetail: SessionDetail;
  currentTime: number;
  linkedSlideIndex: number | null;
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
  onSelectSlide: (slideIndex: number) => void;
  onReorderSlides: (orderedIds: string[]) => Promise<void>;
  onDeleteSlide: (slideId: string) => Promise<void>;
  onEnhanceSlide: (slideId: string) => Promise<boolean>;
  onImportSlides?: (filePath: string, mode: "replace" | "append") => Promise<boolean>;
  onMergeSlides: (slideIdA: string, slideIdB: string) => Promise<boolean>;
  onAskSlide?: (slideId: string, slideLabel: string) => void;
  renderHeader: (extra?: React.ReactNode) => React.ReactNode;
}

export const SlidePreviewPanel: React.FC<SlidePreviewPanelProps> = ({
  engineUrl,
  sessionDetail,
  currentTime,
  linkedSlideIndex,
  syncPulse,
  syncScroll = false,
  scrollSyncTarget = null,
  totalDurationSec = 0,
  onPanelScrollSync,
  onSelectSlide,
  onReorderSlides,
  onDeleteSlide,
  onEnhanceSlide,
  onImportSlides,
  onMergeSlides,
  onAskSlide,
  renderHeader,
}) => {
  const [singleColSlides, setSingleColSlides] = useState(true);
  const [clipFilter, setClipFilter] = useState<"all" | "slides" | "clips">("all");
  const [dragSlideId, setDragSlideId] = useState<string | null>(null);
  const [dropTargetSlideId, setDropTargetSlideId] = useState<string | null>(null);
  const [slideImgVer, setSlideImgVer] = useState(0);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [annotTool, setAnnotTool] = useState<"pan" | "red" | "blue" | "highlight" | "eraser">("pan");
  const [annotations, setAnnotations] = useState<Record<string, string>>({});
  const draggingPanRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const drawingRef = useRef(false);
  const annotCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lightboxImgRef = useRef<HTMLImageElement | null>(null);
  const [pendingImportPath, setPendingImportPath] = useState<string | null>(null);
  const [importingSlides, setImportingSlides] = useState(false);
  const cardRefs = useRef<Array<HTMLDivElement | null>>([]);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const ignoreScrollUntilRef = useRef(0);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wheelLockUntilRef = useRef(0);
  const videoClips = sessionDetail.video_clips ?? [];

  useEffect(() => {
    setAnnotations({});
    let alive = true;
    fetch(`${engineUrl}/api/slides/annotations?session_dir=${encodeURIComponent(sessionDetail.session_dir)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (alive && d?.annotations && typeof d.annotations === "object") {
          setAnnotations(d.annotations);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [engineUrl, sessionDetail.session_dir]);

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [lightboxIndex]);

  useEffect(() => {
    const onWinMouseUp = () => {
      draggingPanRef.current = null;
      if (drawingRef.current && lightboxIndex !== null && sessionDetail.slides[lightboxIndex]) {
        drawingRef.current = false;
        void persistAnnotationCanvas(sessionDetail.slides[lightboxIndex].slide_id);
      }
    };
    window.addEventListener("mouseup", onWinMouseUp);
    return () => window.removeEventListener("mouseup", onWinMouseUp);
  }, [lightboxIndex, sessionDetail.slides]);

  useEffect(() => {
    if (lightboxIndex === null) return;
    const slide = sessionDetail.slides[lightboxIndex];
    const canvas = annotCanvasRef.current;
    if (!slide || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const saved = annotations[slide.slide_id];
    if (saved) {
      const img = new Image();
      img.onload = () => {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      };
      img.src = saved;
    }
  }, [lightboxIndex, annotations]);

  const persistAnnotationCanvas = async (slideId: string, clear = false) => {
    const canvas = annotCanvasRef.current;
    const dataUrl = clear || !canvas ? "" : canvas.toDataURL("image/png");
    setAnnotations((prev) => {
      const next = { ...prev };
      if (dataUrl) next[slideId] = dataUrl;
      else delete next[slideId];
      return next;
    });
    try {
      await fetch(`${engineUrl}/api/slides/annotations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_dir: sessionDetail.session_dir, slide_id: slideId, data_url: dataUrl }),
      });
    } catch {
      // ignore network error
    }
  };

  const fmtSec = (sec: number) => {
    const s = Math.max(0, Math.round(sec));
    return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  };

  const renderClipCard = (clip: NonNullable<SessionDetail["video_clips"]>[number]) => (
    <div
      key={clip.clip_id}
      className="border border-[var(--rl-accent)]/60 bg-[var(--rl-accent-soft)]/25 p-2.5"
    >
      <div className="mb-1.5 flex items-center justify-between text-[11px]">
        <span className="flex items-center gap-1.5 font-mono-tech font-semibold text-[var(--rl-accent)]">
          <Film className="h-3.5 w-3.5" />
          课堂嵌入视频 · {clip.clip_id}
        </span>
        <span className="font-mono-tech text-[10px] text-[var(--rl-muted)]">
          {fmtSec(clip.start_sec)} – {fmtSec(clip.end_sec)} ({clip.duration_sec}s)
        </span>
      </div>
      <video
        controls
        preload="metadata"
        src={`${engineUrl}/api/media/video?path=${encodeURIComponent(
          `${sessionDetail.session_dir}\\slides\\${clip.file}`
        )}`}
        className="aspect-video w-full border border-[var(--rl-line)] bg-black"
      />
    </div>
  );

  useEffect(() => {
    setLightboxIndex(null);
    setSlideImgVer((v) => v + 1);
  }, [sessionDetail.session_dir]);

  useEffect(() => {
    if (lightboxIndex === null) return;
    const total = sessionDetail.slides.length;
    if (total === 0) {
      setLightboxIndex(null);
      return;
    }
    if (lightboxIndex >= total) {
      setLightboxIndex(total - 1);
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setLightboxIndex(null);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setLightboxIndex((i) => (i === null ? null : Math.max(0, i - 1)));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setLightboxIndex((i) => (i === null ? null : Math.min(total - 1, i + 1)));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxIndex, sessionDetail.slides.length]);

  const scrollSlideIntoPanel = (slideZeroIdx: number) => {
    const container = scrollContainerRef.current;
    const targetEl = cardRefs.current[slideZeroIdx];
    if (!container || !targetEl) return;
    const cRect = container.getBoundingClientRect();
    const eRect = targetEl.getBoundingClientRect();
    const targetTop =
      container.scrollTop + (eRect.top - cRect.top) - container.clientHeight / 2 + eRect.height / 2;
    container.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
  };

  useEffect(() => {
    if (syncPulse <= 0 || !linkedSlideIndex) return;
    ignoreScrollUntilRef.current = Date.now() + 1400;
    scrollSlideIntoPanel(linkedSlideIndex - 1);
  }, [syncPulse, linkedSlideIndex]);

  useEffect(() => {
    if (!syncScroll || !scrollSyncTarget || scrollSyncTarget.source === "slides") return;
    const slides = sessionDetail.slides;
    if (slides.length === 0) return;

    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    let targetIdx = -1;
    if (scrollSyncTarget.slideIndex && scrollSyncTarget.slideIndex >= 1 && scrollSyncTarget.slideIndex <= slides.length) {
      targetIdx = scrollSyncTarget.slideIndex - 1;
    } else if (scrollSyncTarget.timeSec > 0) {
      let bestDiff = Infinity;
      for (let i = 0; i < slides.length; i++) {
        const segs = slides[i].segments ?? [];
        if (segs.some((seg) => scrollSyncTarget.timeSec >= seg.start_sec - 1 && scrollSyncTarget.timeSec <= seg.end_sec + 1)) {
          targetIdx = i;
          break;
        }
        const firstStart = segs[0]?.start_sec;
        if (typeof firstStart === "number") {
          const diff = Math.abs(firstStart - scrollSyncTarget.timeSec);
          if (diff < bestDiff) {
            bestDiff = diff;
            targetIdx = i;
          }
        }
      }
    }
    if (targetIdx < 0) {
      targetIdx = Math.min(slides.length - 1, Math.max(0, Math.round(scrollSyncTarget.ratio * (slides.length - 1))));
    }
    ignoreScrollUntilRef.current = Date.now() + 1400;
    scrollSlideIntoPanel(targetIdx);
  }, [syncScroll, scrollSyncTarget, sessionDetail.slides]);

  const handleSlidesScroll = () => {
    if (!syncScroll || !onPanelScrollSync) return;
    if (Date.now() < ignoreScrollUntilRef.current) return;
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      const container = scrollContainerRef.current;
      const slides = sessionDetail.slides;
      if (!container || slides.length === 0) return;
      const rect = container.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;

      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < slides.length; i++) {
        const el = cardRefs.current[i];
        if (!el) continue;
        const cRect = el.getBoundingClientRect();
        const dist = Math.abs(cRect.top + cRect.height / 2 - midY);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
      const ratio = slides.length > 1 ? bestIdx / (slides.length - 1) : 0;
      const sl = slides[bestIdx];
      const timeSec =
        sl?.segments?.[0]?.start_sec ?? (totalDurationSec > 0 ? ratio * totalDurationSec : 0);
      onPanelScrollSync("slides", timeSec, bestIdx + 1, ratio);
    }, 110);
  };

  const handleReorderSlide = async (targetSlideId: string) => {
    if (!dragSlideId || dragSlideId === targetSlideId) return;
    const ids = sessionDetail.slides.map((s) => s.slide_id);
    const fromIdx = ids.indexOf(dragSlideId);
    const toIdx = ids.indexOf(targetSlideId);
    if (fromIdx < 0 || toIdx < 0) return;
    const reordered = [...ids];
    const [moved] = reordered.splice(fromIdx, 1);
    reordered.splice(toIdx, 0, moved);
    setDragSlideId(null);
    await onReorderSlides(reordered);
  };

  const handlePickImportSlides = async () => {
    if (!onImportSlides || importingSlides) return;
    const picked = await window.yanheDesktop?.pickFile([
      { name: "Slides / PDF / Images", extensions: ["pdf", "pptx", "ppt", "png", "jpg", "jpeg", "webp"] },
    ]);
    if (!picked) return;
    if (sessionDetail.slides.length > 0) {
      setPendingImportPath(picked);
      return;
    }
    setImportingSlides(true);
    try {
      const ok = await onImportSlides(picked, "replace");
      if (ok) setSlideImgVer((v) => v + 1);
    } finally {
      setImportingSlides(false);
    }
  };

  const confirmImportSlides = async (mode: "replace" | "append") => {
    if (!pendingImportPath || !onImportSlides) return;
    const targetPath = pendingImportPath;
    setPendingImportPath(null);
    setImportingSlides(true);
    try {
      const ok = await onImportSlides(targetPath, mode);
      if (ok) setSlideImgVer((v) => v + 1);
    } finally {
      setImportingSlides(false);
    }
  };

  return (
    <RhinePanelFrame className="flex h-[66vh] flex-col p-4">
      {renderHeader(
        <div className="flex items-center gap-1.5">
          {onImportSlides && (
            <TechTooltip compact label="手动导入本地 PDF、PPTX/PPT 或图片作为本课 PPT">
              <button
                type="button"
                disabled={importingSlides}
                onClick={() => void handlePickImportSlides()}
                className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-0.5 text-[10px] font-medium text-[var(--rl-accent)] transition-colors hover:border-[var(--rl-accent)] disabled:opacity-50"
              >
                <FolderUp className="h-3 w-3" />
                <span>{importingSlides ? "导入中..." : "导入 PPT"}</span>
              </button>
            </TechTooltip>
          )}
          {videoClips.length > 0 && (
            <div className="flex items-center gap-0.5 border border-[var(--rl-line)] bg-[var(--rl-field)] p-0.5 text-[10px]">
              {(
                [
                  ["all", "全部"],
                  ["slides", "仅PPT"],
                  ["clips", `视频(${videoClips.length})`],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setClipFilter(mode)}
                  className={`px-1.5 py-0.5 transition-colors ${
                    clipFilter === mode
                      ? "bg-[var(--rl-accent)] font-semibold text-[var(--rl-signal-ink)]"
                      : "text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <button
            onClick={() => setSingleColSlides((v) => !v)}
            className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--rl-ink-2)] transition-colors hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
          >
            {singleColSlides ? (
              <>
                <Columns2 className="h-3 w-3" /> 切换双列
              </>
            ) : (
              <>
                <Rows3 className="h-3 w-3" /> 单列大图
              </>
            )}
          </button>
        </div>
      )}
      {pendingImportPath && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border border-[var(--rl-accent)]/50 bg-[var(--rl-accent-soft)] px-2.5 py-1.5 text-[11px]">
          <span className="truncate text-[var(--rl-ink)]">
            当前已有 {sessionDetail.slides.length} 页 PPT，如何导入新文件？
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void confirmImportSlides("replace")}
              className="bg-[var(--rl-signal)] px-2 py-0.5 text-[10px] font-semibold text-[var(--rl-signal-ink)] hover:bg-[var(--rl-accent)]"
            >
              替换现有
            </button>
            <button
              type="button"
              onClick={() => void confirmImportSlides("append")}
              className="border border-[var(--rl-accent)] bg-[var(--rl-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--rl-accent)] hover:bg-[var(--rl-accent)] hover:text-[var(--rl-signal-ink)]"
            >
              追加到末尾
            </button>
            <button
              type="button"
              onClick={() => setPendingImportPath(null)}
              className="px-1.5 py-0.5 text-[10px] text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
            >
              取消
            </button>
          </div>
        </div>
      )}
      <div
        ref={scrollContainerRef}
        onScroll={handleSlidesScroll}
        className={`grid min-h-0 flex-1 gap-3.5 overflow-y-auto pr-1 ${
          singleColSlides ? "grid-cols-1" : "grid-cols-2"
        }`}
      >
        {clipFilter !== "slides" &&
          videoClips
            .filter((c) => !c.after_slide_id)
            .map((clip) => renderClipCard(clip))}
        {clipFilter !== "clips" &&
          sessionDetail.slides.map((sl, idx) => {
          const isTimeMatch =
            currentTime > 0 &&
            (sl.segments ?? []).some(
              (seg) => currentTime >= seg.start_sec - 0.3 && currentTime <= seg.end_sec + 0.3
            );
          const isLinked = linkedSlideIndex === idx + 1 || isTimeMatch;
          const attachedClips = clipFilter === "all" ? videoClips.filter((c) => c.after_slide_id === sl.slide_id) : [];
          return (
          <React.Fragment key={sl.slide_id}>
          <div
            ref={(el) => {
              cardRefs.current[idx] = el;
            }}
            draggable
            onDragStart={() => {
              setDragSlideId(sl.slide_id);
              setDropTargetSlideId(null);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              if (dragSlideId && dragSlideId !== sl.slide_id) {
                setDropTargetSlideId(sl.slide_id);
              }
            }}
            onDragLeave={() => {
              if (dropTargetSlideId === sl.slide_id) {
                setDropTargetSlideId(null);
              }
            }}
            onDragEnd={() => {
              setDragSlideId(null);
              setDropTargetSlideId(null);
            }}
            onDrop={() => {
              setDropTargetSlideId(null);
              void handleReorderSlide(sl.slide_id);
            }}
            className={`group cursor-grab border p-2.5 transition-colors active:cursor-grabbing ${
              idx >= 2 ? "slide-card-perf " : ""
            }${
              dragSlideId === sl.slide_id
                ? "opacity-45 border-[var(--rl-accent)]"
                : dropTargetSlideId === sl.slide_id
                  ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)]/50 ring-2 ring-[var(--rl-accent)]"
                  : isLinked
                    ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)]/40 ring-1 ring-[var(--rl-accent)]/40"
                    : "border-[var(--rl-line)] bg-[var(--rl-field)] hover:border-[var(--rl-accent)]/60"
            }`}
          >
            <div className="relative overflow-hidden bg-[var(--rl-surface-soft)]">
              <img
                src={`${engineUrl}/api/slides/image?path=${encodeURIComponent(
                  `${sessionDetail.session_dir}\\slides\\${sl.image}`
                )}&v=${slideImgVer}`}
                alt={sl.slide_id}
                loading={idx >= 2 ? "lazy" : "eager"}
                decoding="async"
                onClick={() => setLightboxIndex(idx)}
                className="aspect-video w-full cursor-zoom-in object-contain transition-opacity hover:opacity-95"
              />
              <button
                type="button"
                aria-label="放大看高清大图"
                title="放大看高清大图"
                onClick={() => setLightboxIndex(idx)}
                className="absolute right-1.5 bottom-1.5 flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-bg)]/90 px-1.5 py-0.5 text-[10px] text-[var(--rl-ink)] opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)]"
              >
                <Maximize2 className="h-2.5 w-2.5" /> 放大
              </button>
            </div>
            <div className="mt-2 flex items-center justify-between font-mono-tech text-[11px]">
              <button
                onClick={() => onSelectSlide(idx + 1)}
                title="四方联动：点击跳转到对应播放时间与笔记"
                className="flex items-center gap-2 text-[var(--rl-ink-2)] transition-colors hover:text-[var(--rl-accent)]"
              >
                <span className="bg-[var(--rl-surface-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--rl-ink)]">
                  #{String(idx + 1).padStart(2, "0")}
                </span>
                <span>
                  {sl.slide_id}
                  {sl.segments[0] ? ` · ${Math.round(sl.segments[0].start_sec)}s` : ""}
                </span>
              </button>
              <div className="flex items-center gap-1.5">
                {onAskSlide && (
                  <button
                    type="button"
                    aria-label="针对本页 PPT 问 AI"
                    title="针对本页 PPT 问 AI"
                    onClick={() => onAskSlide(sl.slide_id, `#${String(idx + 1).padStart(2, "0")} ${sl.slide_id}`)}
                    className="border border-[var(--rl-accent)]/50 bg-[var(--rl-accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--rl-accent)] opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 hover:bg-[var(--rl-accent)] hover:text-[var(--rl-signal-ink)]"
                  >
                    问 AI
                  </button>
                )}
                <button
                  aria-label="增强此页幻灯片对比度"
                  title="增强此页幻灯片对比度"
                  onClick={async () => {
                    const ok = await onEnhanceSlide(sl.slide_id);
                    if (ok) setSlideImgVer((v) => v + 1);
                  }}
                  className="border border-[var(--rl-line)] px-1.5 py-0.5 text-[10px] text-[var(--rl-muted)] opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)]"
                >
                  增强
                </button>
                {idx < sessionDetail.slides.length - 1 && (
                  <button
                    aria-label="合并此页与下一页幻灯片"
                    title="合并此页与下一页幻灯片"
                    onClick={async () => {
                      const nextId = sessionDetail.slides[idx + 1].slide_id;
                      const ok = await onMergeSlides(sl.slide_id, nextId);
                      if (ok) setSlideImgVer((v) => v + 1);
                    }}
                    className="border border-[var(--rl-line)] px-1.5 py-0.5 text-[10px] text-[var(--rl-muted)] opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)]"
                  >
                    合并
                  </button>
                )}
                <button
                  aria-label="删除此页幻灯片"
                  title="删除此页幻灯片"
                  onClick={() => void onDeleteSlide(sl.slide_id)}
                  className="text-[var(--rl-line-strong)] opacity-60 transition-colors group-hover:opacity-100 group-focus-within:opacity-100 hover:text-red-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
          {attachedClips.map((clip) => renderClipCard(clip))}
          </React.Fragment>
          );
        })}
        {clipFilter === "clips" && videoClips.filter((c) => Boolean(c.after_slide_id)).map((clip) => renderClipCard(clip))}
      </div>

      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {lightboxIndex !== null && sessionDetail.slides[lightboxIndex] && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                className="fixed inset-0 z-[9993] flex items-center justify-center bg-black/80 p-6 backdrop-blur-sm"
                onClick={() => setLightboxIndex(null)}
              >
                <motion.div
                  initial={{ opacity: 0, scale: 0.97 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.97 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className="flex max-h-full w-full max-w-5xl flex-col border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] p-4 shadow-[0_24px_64px_var(--rl-shadow)]"
                  onClick={(e) => e.stopPropagation()}
                >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rl-line)] pb-2.5">
                <div className="flex items-center gap-3 font-mono-tech text-xs">
                  <span className="bg-[var(--rl-signal)] px-2 py-0.5 font-semibold text-[var(--rl-signal-ink)]">
                    #{String(lightboxIndex + 1).padStart(2, "0")} / {String(sessionDetail.slides.length).padStart(2, "0")}
                  </span>
                  <span className="font-semibold text-[var(--rl-ink)]">
                    {sessionDetail.slides[lightboxIndex].slide_id}
                  </span>
                  {sessionDetail.slides[lightboxIndex].segments?.[0] && (
                    <span className="text-[var(--rl-muted)]">
                      · {Math.round(sessionDetail.slides[lightboxIndex].segments[0].start_sec)}s
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="flex items-center border border-[var(--rl-line)] bg-[var(--rl-field)]">
                    <button
                      type="button"
                      title="缩小"
                      onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
                      className="px-2 py-1 text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
                    >
                      <ZoomOut className="h-3.5 w-3.5" />
                    </button>
                    <span className="min-w-[42px] text-center font-mono-tech text-[11px] text-[var(--rl-ink)]">
                      {Math.round(zoom * 100)}%
                    </span>
                    <button
                      type="button"
                      title="局部放大"
                      onClick={() => setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(1))))}
                      className="px-2 py-1 text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
                    >
                      <ZoomIn className="h-3.5 w-3.5" />
                    </button>
                    {zoom > 1 && (
                      <button
                        type="button"
                        title="复位缩放与位置"
                        onClick={() => {
                          setZoom(1);
                          setPan({ x: 0, y: 0 });
                        }}
                        className="border-l border-[var(--rl-line)] px-2 py-1 text-[var(--rl-muted)] hover:text-[var(--rl-accent)]"
                      >
                        <RotateCcw className="h-3 w-3" />
                      </button>
                    )}
                  </div>

                  <div className="flex items-center border border-[var(--rl-line)] bg-[var(--rl-field)]">
                    {(
                      [
                        ["pan", "浏览/拖拽", Move, "text-[var(--rl-ink)]"],
                        ["red", "红笔标注", PenTool, "text-red-500"],
                        ["blue", "蓝笔标注", PenTool, "text-sky-500"],
                        ["highlight", "荧光高亮", Highlighter, "text-amber-500"],
                        ["eraser", "橡皮擦", Eraser, "text-[var(--rl-muted)]"],
                      ] as const
                    ).map(([toolKey, tip, Icon, clr]) => (
                      <button
                        key={toolKey}
                        type="button"
                        title={tip}
                        onClick={() => setAnnotTool(toolKey)}
                        className={`px-2 py-1 transition-colors ${
                          annotTool === toolKey ? "bg-[var(--rl-accent-soft)]" : "hover:bg-[var(--rl-surface-soft)]"
                        } ${clr}`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </button>
                    ))}
                    {annotations[sessionDetail.slides[lightboxIndex].slide_id] && (
                      <button
                        type="button"
                        title="清空本页批注"
                        onClick={() => {
                          const c = annotCanvasRef.current;
                          c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
                          void persistAnnotationCanvas(sessionDetail.slides[lightboxIndex].slide_id, true);
                        }}
                        className="border-l border-[var(--rl-line)] px-2 py-1 text-red-500 hover:bg-red-500/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onSelectSlide(lightboxIndex + 1)}
                    className="border border-[var(--rl-accent)]/60 bg-[var(--rl-accent-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--rl-accent)] transition-colors hover:bg-[var(--rl-accent)] hover:text-[var(--rl-signal-ink)]"
                  >
                    定位视频
                  </button>
                  <TechTooltip compact label="关闭大图预览" shortcut="ESC">
                    <button
                      type="button"
                      onClick={() => setLightboxIndex(null)}
                      className="flex h-7 w-7 items-center justify-center border border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)] hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </TechTooltip>
                </div>
              </div>

              <div
                onWheel={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (e.ctrlKey || zoom > 1) {
                    const delta = e.deltaY < 0 ? 0.25 : -0.25;
                    setZoom((z) => {
                      const next = Math.min(4, Math.max(1, Number((z + delta).toFixed(2))));
                      if (next === 1) setPan({ x: 0, y: 0 });
                      return next;
                    });
                    return;
                  }
                  const now = Date.now();
                  if (now < wheelLockUntilRef.current) return;
                  if (Math.abs(e.deltaY) < 4 && Math.abs(e.deltaX) < 4) return;
                  wheelLockUntilRef.current = now + 140;
                  const dir = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
                  setLightboxIndex((i) => {
                    if (i === null) return null;
                    if (dir > 0) return Math.min(sessionDetail.slides.length - 1, i + 1);
                    return Math.max(0, i - 1);
                  });
                }}
                onMouseDown={(e) => {
                  if (annotTool !== "pan" || zoom <= 1) return;
                  draggingPanRef.current = {
                    startX: e.clientX,
                    startY: e.clientY,
                    origX: pan.x,
                    origY: pan.y,
                  };
                }}
                onMouseMove={(e) => {
                  if (!draggingPanRef.current) return;
                  const dx = e.clientX - draggingPanRef.current.startX;
                  const dy = e.clientY - draggingPanRef.current.startY;
                  setPan({ x: draggingPanRef.current.origX + dx, y: draggingPanRef.current.origY + dy });
                }}
                onMouseUp={() => {
                  draggingPanRef.current = null;
                }}
                onMouseLeave={() => {
                  draggingPanRef.current = null;
                }}
                className={`relative flex min-h-0 flex-1 select-none items-center justify-center overflow-hidden bg-[var(--rl-field)] p-2 ${
                  annotTool === "pan" && zoom > 1 ? "cursor-grab active:cursor-grabbing" : ""
                }`}
              >
                <div
                  style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transformOrigin: "center center" }}
                  className="relative inline-block transition-transform duration-75"
                >
                  <img
                    ref={lightboxImgRef}
                    draggable={false}
                    src={`${engineUrl}/api/slides/image?path=${encodeURIComponent(
                      `${sessionDetail.session_dir}\\slides\\${sessionDetail.slides[lightboxIndex].image}`
                    )}&v=${slideImgVer}`}
                    alt={sessionDetail.slides[lightboxIndex].slide_id}
                    className="max-h-[75vh] w-auto object-contain"
                  />
                  <canvas
                    ref={annotCanvasRef}
                    width={1280}
                    height={720}
                    onMouseDown={(e) => {
                      if (annotTool === "pan") return;
                      e.stopPropagation();
                      const canvas = annotCanvasRef.current;
                      if (!canvas) return;
                      const rect = canvas.getBoundingClientRect();
                      const x = ((e.clientX - rect.left) / rect.width) * canvas.width;
                      const y = ((e.clientY - rect.top) / rect.height) * canvas.height;
                      const ctx = canvas.getContext("2d");
                      if (!ctx) return;
                      drawingRef.current = true;
                      ctx.beginPath();
                      ctx.moveTo(x, y);
                      ctx.lineCap = "round";
                      ctx.lineJoin = "round";
                      if (annotTool === "eraser") {
                        ctx.globalCompositeOperation = "destination-out";
                        ctx.lineWidth = 28;
                      } else if (annotTool === "highlight") {
                        ctx.globalCompositeOperation = "source-over";
                        ctx.strokeStyle = "rgba(250, 204, 21, 0.42)";
                        ctx.lineWidth = 22;
                      } else {
                        ctx.globalCompositeOperation = "source-over";
                        ctx.strokeStyle = annotTool === "blue" ? "#0ea5e9" : "#ef4444";
                        ctx.lineWidth = 4;
                      }
                    }}
                    onMouseMove={(e) => {
                      if (!drawingRef.current || annotTool === "pan") return;
                      const canvas = annotCanvasRef.current;
                      if (!canvas) return;
                      const rect = canvas.getBoundingClientRect();
                      const x = ((e.clientX - rect.left) / rect.width) * canvas.width;
                      const y = ((e.clientY - rect.top) / rect.height) * canvas.height;
                      const ctx = canvas.getContext("2d");
                      if (!ctx) return;
                      ctx.lineTo(x, y);
                      ctx.stroke();
                    }}
                    onMouseUp={() => {
                      if (!drawingRef.current) return;
                      drawingRef.current = false;
                      void persistAnnotationCanvas(sessionDetail.slides[lightboxIndex].slide_id);
                    }}
                    onMouseLeave={() => {
                      if (!drawingRef.current) return;
                      drawingRef.current = false;
                      void persistAnnotationCanvas(sessionDetail.slides[lightboxIndex].slide_id);
                    }}
                    className={`absolute inset-0 h-full w-full ${
                      annotTool === "pan" ? "pointer-events-none" : "cursor-crosshair"
                    }`}
                  />
                </div>
                {lightboxIndex > 0 && zoom === 1 && annotTool === "pan" && (
                  <button
                    type="button"
                    aria-label="上一页"
                    onClick={() => setLightboxIndex((i) => (i === null ? null : Math.max(0, i - 1)))}
                    className="group/nav absolute inset-y-2 left-2 flex w-1/3 items-center justify-start pl-3 text-transparent transition-colors hover:text-[var(--rl-ink)] focus:outline-none"
                  >
                    <span className="flex h-9 w-9 items-center justify-center border border-transparent bg-transparent transition-all group-hover/nav:border-[var(--rl-line-strong)] group-hover/nav:bg-[var(--rl-surface)]/85 group-hover/nav:backdrop-blur-sm">
                      <ChevronLeft className="h-5 w-5" />
                    </span>
                  </button>
                )}
                {lightboxIndex < sessionDetail.slides.length - 1 && zoom === 1 && annotTool === "pan" && (
                  <button
                    type="button"
                    aria-label="下一页"
                    onClick={() =>
                      setLightboxIndex((i) =>
                        i === null ? null : Math.min(sessionDetail.slides.length - 1, i + 1)
                      )
                    }
                    className="group/nav absolute inset-y-2 right-2 flex w-1/3 items-center justify-end pr-3 text-transparent transition-colors hover:text-[var(--rl-ink)] focus:outline-none"
                  >
                    <span className="flex h-9 w-9 items-center justify-center border border-transparent bg-transparent transition-all group-hover/nav:border-[var(--rl-line-strong)] group-hover/nav:bg-[var(--rl-surface)]/85 group-hover/nav:backdrop-blur-sm">
                      <ChevronRight className="h-5 w-5" />
                    </span>
                  </button>
                )}
              </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </RhinePanelFrame>
  );
};
