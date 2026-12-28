import React, { useEffect, useRef, useState } from "react";
import { Columns2, Film, FolderUp, Maximize2, Rows3, Star, Trash2 } from "lucide-react";
import { RhinePanelFrame } from "../RhineDecorations";
import { RhineEmptyState } from "../RhinePageStates";
import { TechTooltip } from "../TechTooltip";
import { handleDragEdgeAutoScroll } from "../../lib/dragAutoScroll";
import type { ScrollSyncTarget, SessionDetail } from "../WorkbenchView";
import { SlideLightboxModal, type SlideFavoriteMeta } from "./SlideLightboxModal";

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
  onClaimScrollOwner?: (source: "slides" | "editor" | "transcript") => void;
  onSelectSlide: (slideIndex: number) => void;
  onReorderSlides: (orderedIds: string[]) => Promise<void>;
  onDeleteSlide: (slideId: string) => Promise<void>;
  onEnhanceSlide: (slideId: string) => Promise<boolean>;
  onImportSlides?: (filePath: string, mode: "replace" | "append") => Promise<boolean>;
  onMergeSlides: (slideIdA: string, slideIdB: string) => Promise<boolean>;
  onAskSlide?: (slideId: string, slideLabel: string) => void;
  renderHeader: (extra?: React.ReactNode) => React.ReactNode;
}

const extractSlideTitle = (ocrText?: string): string => {
  if (!ocrText) return "";
  const lines = ocrText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 2 && !/^[\d\s\-./\\|]+$/.test(l));
  return lines[0] ?? "";
};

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
  onClaimScrollOwner,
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
  const [clipFilter, setClipFilter] = useState<"all" | "favorites" | "slides" | "clips">("all");
  const [dragSlideId, setDragSlideId] = useState<string | null>(null);
  const [dropTargetSlideId, setDropTargetSlideId] = useState<string | null>(null);
  const [slideImgVer, setSlideImgVer] = useState(0);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [annotations, setAnnotations] = useState<Record<string, string>>({});
  const [favorites, setFavorites] = useState<Record<string, SlideFavoriteMeta>>({});
  const [favError, setFavError] = useState<string | null>(null);
  const [pendingImportPath, setPendingImportPath] = useState<string | null>(null);
  const [importingSlides, setImportingSlides] = useState(false);
  const cardRefs = useRef<Array<HTMLDivElement | null>>([]);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const ignoreScrollUntilRef = useRef(0);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const videoClips = sessionDetail.video_clips ?? [];
  const favoriteCount = sessionDetail.slides.filter((s) => Boolean(favorites[s.slide_id])).length;

  useEffect(() => {
    setAnnotations({});
    setFavorites({});
    setFavError(null);
    let alive = true;
    fetch(`${engineUrl}/api/slides/annotations?session_dir=${encodeURIComponent(sessionDetail.session_dir)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (alive && d?.annotations && typeof d.annotations === "object") {
          setAnnotations(d.annotations);
        }
      })
      .catch(() => {});
    fetch(`${engineUrl}/api/slides/favorites?session_dir=${encodeURIComponent(sessionDetail.session_dir)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (alive && d?.favorites && typeof d.favorites === "object") {
          setFavorites(d.favorites);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [engineUrl, sessionDetail.session_dir]);

  const handleToggleFavorite = async (slideId: string, nextStarred?: boolean, noteOverride?: string) => {
    const prevMap = favorites;
    const isCurrentlyFav = Boolean(prevMap[slideId]);
    const starred = nextStarred ?? !isCurrentlyFav;
    const nextNote = noteOverride !== undefined ? noteOverride : prevMap[slideId]?.note ?? "";
    setFavError(null);
    setFavorites((prev) => {
      const copy = { ...prev };
      if (starred) {
        copy[slideId] = {
          note: nextNote,
          created_at: prev[slideId]?.created_at || new Date().toISOString().slice(0, 19),
        };
      } else {
        delete copy[slideId];
      }
      return copy;
    });
    try {
      const payload: Record<string, unknown> = {
        session_dir: sessionDetail.session_dir,
        slide_id: slideId,
        starred,
      };
      if (noteOverride !== undefined) payload.note = noteOverride;
      const resp = await fetch(`${engineUrl}/api/slides/favorites`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!resp.ok) throw new Error("保存失败");
      const data = await resp.json();
      if (data?.favorites && typeof data.favorites === "object") {
        setFavorites(data.favorites);
      }
    } catch {
      setFavorites(prevMap);
      setFavError("收藏状态保存失败，请检查后台连接");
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
          `${sessionDetail.session_dir}/slides/${clip.file}`
        )}`}
        className="aspect-video w-full border border-[var(--rl-line)] bg-black"
      />
    </div>
  );

  useEffect(() => {
    setLightboxIndex(null);
    setSlideImgVer((v) => v + 1);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [sessionDetail.session_dir]);

  const scrollSlideIntoPanel = (slideZeroIdx: number, smooth = true) => {
    const container = scrollContainerRef.current;
    const targetEl = cardRefs.current[slideZeroIdx];
    if (!container || !targetEl) return false;
    const cRect = container.getBoundingClientRect();
    const eRect = targetEl.getBoundingClientRect();
    const topPad = Math.min(48, Math.max(16, container.clientHeight * 0.06));
    const targetTop = Math.max(0, container.scrollTop + (eRect.top - cRect.top) - topPad);
    if (!smooth && Math.abs(targetTop - container.scrollTop) < 28) return false;
    container.scrollTo({ top: targetTop, behavior: "smooth" });
    return true;
  };

  useEffect(() => {
    if (syncPulse <= 0 || !linkedSlideIndex) return;
    ignoreScrollUntilRef.current = Date.now() + 900;
    scrollSlideIntoPanel(linkedSlideIndex - 1, true);
  }, [syncPulse, linkedSlideIndex]);

  useEffect(() => {
    if (!syncScroll || !scrollSyncTarget || scrollSyncTarget.source === "slides") return;
    const slides = sessionDetail.slides;
    if (slides.length === 0) return;

    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    let targetIdx = -1;
    const candidateIdx =
      scrollSyncTarget.slideIndex &&
      scrollSyncTarget.slideIndex >= 1 &&
      scrollSyncTarget.slideIndex <= slides.length
        ? scrollSyncTarget.slideIndex - 1
        : -1;
    // 若同时带有真实时间戳，先校验 #P页码 的出现时间段是否真的接近 timeSec（<=90s）；
    // 旧笔记重抽过 PPT 后编号可能过期，此时丢弃错位编号，改用真实时间匹配。
    let candidateMatchesTime = candidateIdx >= 0;
    if (candidateIdx >= 0 && scrollSyncTarget.timeSec > 0) {
      const candSegs = slides[candidateIdx].segments ?? [];
      candidateMatchesTime = candSegs.some(
        (seg) =>
          scrollSyncTarget.timeSec >= seg.start_sec - 90 &&
          scrollSyncTarget.timeSec <= seg.end_sec + 90
      );
    }
    if (candidateMatchesTime) {
      targetIdx = candidateIdx;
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
    if (scrollSlideIntoPanel(targetIdx, false)) {
      ignoreScrollUntilRef.current = Date.now() + 1200;
    }
  }, [syncScroll, scrollSyncTarget, sessionDetail.slides.length]);

  const claimSlidesScroll = () => {
    ignoreScrollUntilRef.current = 0;
    onClaimScrollOwner?.("slides");
  };

  const handleSlidesScroll = () => {
    if (!syncScroll || !onPanelScrollSync) return;
    if (Date.now() < ignoreScrollUntilRef.current) return;
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      const container = scrollContainerRef.current;
      const slides = sessionDetail.slides;
      if (!container || slides.length === 0) return;
      const rect = container.getBoundingClientRect();
      // Compare against viewport center (~45%) so tall PPT cards match the slide actually occupying the screen.
      const centerY = rect.top + rect.height * 0.45;

      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < slides.length; i++) {
        const el = cardRefs.current[i];
        if (!el) continue;
        const cRect = el.getBoundingClientRect();
        const dist = Math.abs(cRect.top + cRect.height / 2 - centerY);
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
    }, 60);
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
    <RhinePanelFrame className="flex h-full min-h-0 flex-col p-4">
      {renderHeader(
        <div className="flex items-center gap-1.5">
          {onImportSlides && (
            <TechTooltip compact label="手动导入本地 PDF、PPTX/PPT 或图片作为本课 PPT">
              <button
                type="button"
                disabled={importingSlides}
                onClick={() => void handlePickImportSlides()}
                className="flex h-6 items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 text-[11px] font-medium text-[var(--rl-accent)] transition-colors hover:border-[var(--rl-accent)] disabled:opacity-50"
              >
                <FolderUp className="h-3 w-3" />
                <span>{importingSlides ? "导入中..." : "导入 PPT"}</span>
              </button>
            </TechTooltip>
          )}
          <div className="flex items-center gap-0.5 border border-[var(--rl-line)] bg-[var(--rl-field)] p-0.5 text-[10px]">
            {(videoClips.length > 0
              ? ([
                  ["all", "全部"],
                  ["favorites", `收藏(${favoriteCount})`],
                  ["slides", "仅PPT"],
                  ["clips", `视频(${videoClips.length})`],
                ] as const)
              : ([
                  ["all", "全部"],
                  ["favorites", `收藏(${favoriteCount})`],
                ] as const)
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
          <TechTooltip compact label={singleColSlides ? "切换为双列网格视图" : "切换为单列大图视图"}>
            <button
              onClick={() => setSingleColSlides((v) => !v)}
              className="flex h-6 items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 text-[11px] font-medium text-[var(--rl-ink-2)] transition-colors hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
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
          </TechTooltip>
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
      {favError && (
        <div className="mb-2 border border-[var(--rl-danger-line)] bg-[var(--rl-danger-soft)] px-2.5 py-1 text-[11px] text-[var(--rl-danger)]">
          {favError}
        </div>
      )}
      <div
        ref={scrollContainerRef}
        onWheel={claimSlidesScroll}
        onPointerDown={claimSlidesScroll}
        onTouchStart={claimSlidesScroll}
        onScroll={handleSlidesScroll}
        className={`grid min-h-0 flex-1 gap-3.5 overflow-y-auto pr-1 ${
          singleColSlides ? "grid-cols-1" : "grid-cols-2"
        }`}
      >
        {clipFilter === "favorites" && favoriteCount === 0 && (
          <div className="col-span-full py-10">
            <RhineEmptyState
              code="STAR // 暂无收藏"
              title="本节课还没有收藏的 PPT"
              description="悬停 PPT 卡片点击右上角星标，或在放大灯箱中按 S 键即可收藏重点页。"
            />
          </div>
        )}
        {(clipFilter === "all" || clipFilter === "clips") &&
          videoClips
            .filter((c) => !c.after_slide_id)
            .map((clip) => renderClipCard(clip))}
        {clipFilter !== "clips" &&
          sessionDetail.slides.map((sl, idx) => {
          const isFav = Boolean(favorites[sl.slide_id]);
          if (clipFilter === "favorites" && !isFav) return null;
          const isTimeMatch =
            currentTime > 0 &&
            (sl.segments ?? []).some(
              (seg) => currentTime >= seg.start_sec - 0.3 && currentTime <= seg.end_sec + 0.3
            );
          const isLinked = linkedSlideIndex === idx + 1 || isTimeMatch;
          const attachedClips = clipFilter === "all" ? videoClips.filter((c) => c.after_slide_id === sl.slide_id) : [];
          const titleText = extractSlideTitle(sl.ocr_text);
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
              handleDragEdgeAutoScroll(e, scrollContainerRef.current);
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
                  `${sessionDetail.session_dir}/slides/${sl.image}`
                )}&v=${slideImgVer}`}
                alt={sl.slide_id}
                loading={idx >= 2 ? "lazy" : "eager"}
                decoding="async"
                onClick={() => setLightboxIndex(idx)}
                className="aspect-video w-full cursor-zoom-in object-contain transition-opacity hover:opacity-95"
              />
              <TechTooltip compact label={isFav ? "取消收藏此页 PPT" : "收藏此页重点 PPT"}>
                <button
                  type="button"
                  aria-label={isFav ? "取消收藏此页 PPT" : "收藏此页重点 PPT"}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleToggleFavorite(sl.slide_id);
                  }}
                  className={`absolute top-1.5 right-1.5 z-10 flex h-6 w-6 items-center justify-center border transition-all ${
                    isFav
                      ? "border-[var(--rl-accent)] bg-[var(--rl-accent)] text-[var(--rl-signal-ink)] opacity-100"
                      : "border-[var(--rl-line)] bg-[var(--rl-bg)]/90 text-[var(--rl-muted)] opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)]"
                  }`}
                >
                  <Star className={`h-3.5 w-3.5 ${isFav ? "fill-current" : ""}`} />
                </button>
              </TechTooltip>
              {annotations[sl.slide_id] && (
                <>
                  <img
                    src={annotations[sl.slide_id]}
                    alt={`${sl.slide_id} 批注`}
                    className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                  />
                  <TechTooltip compact label="本页含手写批注">
                    <span className="pointer-events-auto absolute top-1.5 left-1.5 border border-[var(--rl-accent)]/60 bg-[var(--rl-bg)]/85 px-1.5 py-0.5 font-mono-tech text-[9px] font-bold text-[var(--rl-accent)]">
                      MARK
                    </span>
                  </TechTooltip>
                </>
              )}
              {sl.steps && sl.steps.length > 0 && (
                <TechTooltip compact label={`本页保留 ${sl.steps.length} 个历史分步 + 完整版，点击放大可切换回看`}>
                  <button
                    type="button"
                    onClick={() => setLightboxIndex(idx)}
                    className="pointer-events-auto absolute bottom-1.5 left-1.5 border border-[var(--rl-line-strong)] bg-[var(--rl-bg)]/90 px-1.5 py-0.5 font-mono-tech text-[9px] font-semibold text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)]"
                  >
                    {sl.steps.length + 1} 步
                  </button>
                </TechTooltip>
              )}
              <TechTooltip compact label="放大看高清大图">
                <button
                  type="button"
                  aria-label="放大看高清大图"
                  onClick={() => setLightboxIndex(idx)}
                  className="absolute right-1.5 bottom-1.5 flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-bg)]/90 px-1.5 py-0.5 text-[10px] text-[var(--rl-ink)] opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)]"
                >
                  <Maximize2 className="h-2.5 w-2.5" /> 放大
                </button>
              </TechTooltip>
            </div>
            <div className="mt-2 flex items-center justify-between font-mono-tech text-[11px]">
              <TechTooltip compact label="四方联动：点击跳转到对应播放时间与笔记">
                <button
                  onClick={() => onSelectSlide(idx + 1)}
                  className="flex items-center gap-2 text-[var(--rl-ink-2)] transition-colors hover:text-[var(--rl-accent)]"
                >
                  <span className="bg-[var(--rl-surface-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--rl-ink)]">
                    #{String(idx + 1).padStart(2, "0")}
                  </span>
                  <span>
                    {sl.slide_id}
                    {sl.segments[0] ? ` · ${fmtSec(sl.segments[0].start_sec)}` : ""}
                  </span>
                </button>
              </TechTooltip>
              <div className="flex items-center gap-1.5">
                {onAskSlide && (
                  <TechTooltip compact label="针对本页 PPT 问 AI">
                    <button
                      type="button"
                      aria-label="针对本页 PPT 问 AI"
                      onClick={() => onAskSlide(sl.slide_id, `#${String(idx + 1).padStart(2, "0")} ${sl.slide_id}`)}
                      className="border border-[var(--rl-accent)]/50 bg-[var(--rl-accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--rl-accent)] opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 hover:bg-[var(--rl-accent)] hover:text-[var(--rl-signal-ink)]"
                    >
                      问 AI
                    </button>
                  </TechTooltip>
                )}
                <TechTooltip compact label="增强此页幻灯片对比度">
                  <button
                    aria-label="增强此页幻灯片对比度"
                    onClick={async () => {
                      const ok = await onEnhanceSlide(sl.slide_id);
                      if (ok) setSlideImgVer((v) => v + 1);
                    }}
                    className="border border-[var(--rl-line)] px-1.5 py-0.5 text-[10px] text-[var(--rl-muted)] opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)]"
                  >
                    增强
                  </button>
                </TechTooltip>
                {idx < sessionDetail.slides.length - 1 && (
                  <TechTooltip compact label="合并此页与下一页幻灯片">
                    <button
                      aria-label="合并此页与下一页幻灯片"
                      onClick={async () => {
                        const nextId = sessionDetail.slides[idx + 1].slide_id;
                        const ok = await onMergeSlides(sl.slide_id, nextId);
                        if (ok) setSlideImgVer((v) => v + 1);
                      }}
                      className="border border-[var(--rl-line)] px-1.5 py-0.5 text-[10px] text-[var(--rl-muted)] opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)]"
                    >
                      合并
                    </button>
                  </TechTooltip>
                )}
                <TechTooltip compact label="删除此页幻灯片">
                  <button
                    aria-label="删除此页幻灯片"
                    onClick={() => void onDeleteSlide(sl.slide_id)}
                    className="text-[var(--rl-line-strong)] opacity-60 transition-colors group-hover:opacity-100 group-focus-within:opacity-100 hover:text-[var(--rl-danger)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </TechTooltip>
              </div>
            </div>
            {titleText && (
              <TechTooltip compact label={titleText}>
                <div className="mt-1 truncate text-[11px] text-[var(--rl-ink-2)]">
                  {titleText}
                </div>
              </TechTooltip>
            )}
          </div>
          {attachedClips.map((clip) => renderClipCard(clip))}
          </React.Fragment>
          );
        })}
        {clipFilter === "clips" && videoClips.filter((c) => Boolean(c.after_slide_id)).map((clip) => renderClipCard(clip))}
      </div>

      <SlideLightboxModal
        engineUrl={engineUrl}
        sessionDetail={sessionDetail}
        lightboxIndex={lightboxIndex}
        setLightboxIndex={setLightboxIndex}
        slideImgVer={slideImgVer}
        annotations={annotations}
        favorites={favorites}
        onToggleFavorite={(slideId, starred, note) => void handleToggleFavorite(slideId, starred, note)}
        onUpdateAnnotation={(slideId, dataUrl) => {
          setAnnotations((prev) => {
            const next = { ...prev };
            if (dataUrl) next[slideId] = dataUrl;
            else delete next[slideId];
            return next;
          });
        }}
        onSelectSlide={onSelectSlide}
      />
    </RhinePanelFrame>
  );
};
