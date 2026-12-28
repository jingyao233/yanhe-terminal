import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronLeft, ChevronRight, Eraser, Highlighter, Move, PenTool, RotateCcw, Star, Trash2, Undo2, X, ZoomIn, ZoomOut } from "lucide-react";
import { TechTooltip } from "../TechTooltip";
import type { SessionDetail } from "../WorkbenchView";

export interface SlideFavoriteMeta {
  note?: string;
  created_at?: string;
}

interface SlideLightboxModalProps {
  engineUrl: string;
  sessionDetail: SessionDetail;
  lightboxIndex: number | null;
  setLightboxIndex: React.Dispatch<React.SetStateAction<number | null>>;
  slideImgVer: number;
  annotations: Record<string, string>;
  favorites: Record<string, SlideFavoriteMeta>;
  onToggleFavorite: (slideId: string, starred?: boolean, note?: string) => void;
  onUpdateAnnotation: (slideId: string, dataUrl: string) => void;
  onSelectSlide: (slideIndex: number) => void;
}

export const SlideLightboxModal: React.FC<SlideLightboxModalProps> = ({
  engineUrl,
  sessionDetail,
  lightboxIndex,
  setLightboxIndex,
  slideImgVer,
  annotations,
  favorites,
  onToggleFavorite,
  onUpdateAnnotation,
  onSelectSlide,
}) => {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [annotTool, setAnnotTool] = useState<"pan" | "red" | "blue" | "highlight" | "eraser">("pan");
  const [annotSize, setAnnotSize] = useState<"sm" | "md" | "lg">("md");
  const [annotError, setAnnotError] = useState<string | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [activeStepIdx, setActiveStepIdx] = useState<number | null>(null);
  const [favNoteDraft, setFavNoteDraft] = useState("");

  const draggingPanRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const drawingRef = useRef(false);
  const annotCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const undoStackRef = useRef<string[]>([]);
  const strokeSnapshotRef = useRef<ImageData | null>(null);
  const strokePointsRef = useRef<Array<{ x: number; y: number }>>([]);
  const zoomCooldownUntilRef = useRef(0);
  const wheelLockUntilRef = useRef(0);
  const panBoxRef = useRef<HTMLDivElement | null>(null);
  const panLiveRef = useRef({ x: 0, y: 0 });
  const zoomLiveRef = useRef(1);
  zoomLiveRef.current = zoom;
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({ w: 1280, h: 720 });
  const lightboxViewportRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    panLiveRef.current = { x: 0, y: 0 };
    undoStackRef.current = [];
    strokeSnapshotRef.current = null;
    strokePointsRef.current = [];
    setCanUndo(false);
    setAnnotError(null);
    setActiveStepIdx(null);
    const sid = lightboxIndex !== null ? sessionDetail.slides[lightboxIndex]?.slide_id : "";
    setFavNoteDraft(sid ? favorites[sid]?.note ?? "" : "");
  }, [lightboxIndex]);

  const drawSmoothStroke = (
    ctx: CanvasRenderingContext2D,
    pts: Array<{ x: number; y: number }>,
    tool: "red" | "blue" | "highlight" | "eraser",
    size: "sm" | "md" | "lg"
  ) => {
    if (pts.length === 0) return;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    const penWidth = size === "sm" ? 2.5 : size === "lg" ? 7.5 : 4.5;
    const hlWidth = size === "sm" ? 14 : size === "lg" ? 32 : 22;
    const erWidth = size === "sm" ? 16 : size === "lg" ? 42 : 28;

    if (tool === "eraser") {
      ctx.globalCompositeOperation = "destination-out";
      ctx.strokeStyle = "rgba(0,0,0,1)";
      ctx.fillStyle = "rgba(0,0,0,1)";
      ctx.lineWidth = erWidth;
    } else if (tool === "highlight") {
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = "rgba(250, 204, 21, 0.38)";
      ctx.fillStyle = "rgba(250, 204, 21, 0.38)";
      ctx.lineWidth = hlWidth;
    } else {
      const color = tool === "blue" ? "#0ea5e9" : "#ef4444";
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = penWidth;
    }

    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++) {
      const midX = (pts[i].x + pts[i + 1].x) / 2;
      const midY = (pts[i].y + pts[i + 1].y) / 2;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
    ctx.restore();
  };

  const persistAnnotationCanvas = async (slideId: string, clear = false) => {
    const canvas = annotCanvasRef.current;
    const dataUrl = clear || !canvas ? "" : canvas.toDataURL("image/png");
    onUpdateAnnotation(slideId, dataUrl);
    setAnnotError(null);
    try {
      const resp = await fetch(`${engineUrl}/api/slides/annotations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_dir: sessionDetail.session_dir, slide_id: slideId, data_url: dataUrl }),
      });
      if (!resp.ok) {
        setAnnotError("批注保存失败，请检查后台连接");
      }
    } catch {
      setAnnotError("批注保存失败，请检查后台连接");
    }
  };

  const pushUndoSnapshot = () => {
    const canvas = annotCanvasRef.current;
    if (!canvas) return;
    const snap = canvas.toDataURL("image/png");
    undoStackRef.current = [...undoStackRef.current.slice(-19), snap];
    setCanUndo(true);
  };

  const handleUndoAnnotation = () => {
    if (lightboxIndex === null) return;
    const slide = sessionDetail.slides[lightboxIndex];
    const canvas = annotCanvasRef.current;
    if (!slide || !canvas || undoStackRef.current.length === 0) return;
    const prevUrl = undoStackRef.current[undoStackRef.current.length - 1];
    undoStackRef.current = undoStackRef.current.slice(0, -1);
    setCanUndo(undoStackRef.current.length > 0);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (prevUrl) {
      const img = new Image();
      img.onload = () => {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        void persistAnnotationCanvas(slide.slide_id);
      };
      img.src = prevUrl;
    } else {
      void persistAnnotationCanvas(slide.slide_id, true);
    }
  };

  useEffect(() => {
    const onWinMouseUp = () => {
      if (draggingPanRef.current) {
        draggingPanRef.current = null;
        setPan({ ...panLiveRef.current });
      }
      if (drawingRef.current && lightboxIndex !== null && sessionDetail.slides[lightboxIndex]) {
        drawingRef.current = false;
        strokeSnapshotRef.current = null;
        strokePointsRef.current = [];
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
  }, [lightboxIndex, annotations, sessionDetail.slides]);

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
      const target = e.target as HTMLElement | null;
      const inEditable =
        target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        if (inEditable) return;
        e.preventDefault();
        handleUndoAnnotation();
      } else if (e.key === "Escape") {
        if (annotTool !== "pan") {
          setAnnotTool("pan");
        } else {
          setLightboxIndex(null);
        }
      } else if (!inEditable && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        const cur = sessionDetail.slides[lightboxIndex];
        if (cur) onToggleFavorite(cur.slide_id);
      } else if (!inEditable && !e.ctrlKey && !e.metaKey && !e.altKey && e.key >= "1" && e.key <= "5") {
        e.preventDefault();
        const toolMap: Record<string, "pan" | "red" | "blue" | "highlight" | "eraser"> = {
          "1": "pan",
          "2": "red",
          "3": "blue",
          "4": "highlight",
          "5": "eraser",
        };
        setAnnotTool(toolMap[e.key]);
      } else if (!inEditable && e.key === "ArrowLeft") {
        e.preventDefault();
        setLightboxIndex((i) => (i === null ? null : Math.max(0, i - 1)));
      } else if (!inEditable && e.key === "ArrowRight") {
        e.preventDefault();
        setLightboxIndex((i) => (i === null ? null : Math.min(total - 1, i + 1)));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxIndex, sessionDetail.slides, annotTool, onToggleFavorite]);

  if (typeof document === "undefined") return null;

  return createPortal(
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
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="relative flex max-h-[90vh] max-w-[90vw] flex-col border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] p-4 shadow-[0_24px_64px_rgba(0,0,0,0.45)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rl-line)] pb-2">
              <div className="flex items-center gap-3 font-mono-tech text-xs">
                <span className="bg-[var(--rl-signal)] px-2 py-0.5 font-semibold text-[var(--rl-signal-ink)]">
                  #{String(lightboxIndex + 1).padStart(2, "0")} / {String(sessionDetail.slides.length).padStart(2, "0")}
                </span>
                <span className="font-semibold text-[var(--rl-ink)]">
                  {sessionDetail.slides[lightboxIndex].slide_id}
                </span>
                {sessionDetail.slides[lightboxIndex].segments[0] && (
                  <span className="text-[var(--rl-muted)]">
                    @{Math.round(sessionDetail.slides[lightboxIndex].segments[0].start_sec)}s
                  </span>
                )}
                {(() => {
                  const rawSteps = sessionDetail.slides[lightboxIndex].steps || [];
                  const seenImgs = new Set<string>();
                  const displaySteps = rawSteps.filter((st) => {
                    const key = st.image || "";
                    if (key && seenImgs.has(key)) return false;
                    if (key) seenImgs.add(key);
                    return true;
                  });
                  if (displaySteps.length === 0) return null;
                  return (
                    <div className="flex items-center border border-[var(--rl-line)] bg-[var(--rl-field)] p-0.5 text-[10px]">
                      {displaySteps.map((st, sIdx) => (
                        <button
                          key={`${st.image}-${sIdx}`}
                          type="button"
                          onClick={() => setActiveStepIdx(sIdx)}
                          className={`px-1.5 py-0.5 transition-colors ${
                            activeStepIdx === sIdx
                              ? "bg-[var(--rl-accent)] font-semibold text-[var(--rl-signal-ink)]"
                              : "text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
                          }`}
                        >
                          {`步 ${sIdx + 1}`}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setActiveStepIdx(null)}
                        className={`px-1.5 py-0.5 transition-colors ${
                          activeStepIdx === null
                            ? "bg-[var(--rl-accent)] font-semibold text-[var(--rl-signal-ink)]"
                            : "text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
                        }`}
                      >
                        完整
                      </button>
                    </div>
                  );
                })()}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {(() => {
                  const curSlide = sessionDetail.slides[lightboxIndex];
                  const isFav = Boolean(favorites[curSlide.slide_id]);
                  return (
                    <TechTooltip compact label={isFav ? "取消收藏此页" : "收藏此页重点 PPT"} shortcut="S">
                      <button
                        type="button"
                        onClick={() => onToggleFavorite(curSlide.slide_id)}
                        className={`flex h-7 items-center gap-1 border px-2 text-[11px] font-semibold transition-colors ${
                          isFav
                            ? "border-[var(--rl-accent)] bg-[var(--rl-accent)] text-[var(--rl-signal-ink)]"
                            : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-ink-2)] hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)]"
                        }`}
                      >
                        <Star className={`h-3 w-3 ${isFav ? "fill-current" : ""}`} />
                        <span>{isFav ? "已收藏" : "收藏"}</span>
                      </button>
                    </TechTooltip>
                  );
                })()}
                <div className="flex items-center border border-[var(--rl-line)] bg-[var(--rl-field)]">
                  <TechTooltip compact label="上一页" shortcut="←">
                    <button
                      type="button"
                      disabled={lightboxIndex <= 0}
                      onClick={() => setLightboxIndex((i) => (i === null ? null : Math.max(0, i - 1)))}
                      className="px-1.5 py-1 text-[var(--rl-muted)] hover:text-[var(--rl-ink)] disabled:opacity-30"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                  </TechTooltip>
                  <TechTooltip compact label="下一页" shortcut="→">
                    <button
                      type="button"
                      disabled={lightboxIndex >= sessionDetail.slides.length - 1}
                      onClick={() =>
                        setLightboxIndex((i) =>
                          i === null ? null : Math.min(sessionDetail.slides.length - 1, i + 1)
                        )
                      }
                      className="border-l border-[var(--rl-line)] px-1.5 py-1 text-[var(--rl-muted)] hover:text-[var(--rl-ink)] disabled:opacity-30"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </TechTooltip>
                </div>

                <div className="flex items-center border border-[var(--rl-line)] bg-[var(--rl-field)]">
                  <TechTooltip compact label="缩小">
                    <button
                      type="button"
                      onClick={() => {
                        zoomCooldownUntilRef.current = Date.now() + 450;
                        setZoom((z) => {
                          const next = Math.max(1, Number((z - 0.5).toFixed(1)));
                          if (next === 1) {
                            panLiveRef.current = { x: 0, y: 0 };
                            setPan({ x: 0, y: 0 });
                          }
                          return next;
                        });
                      }}
                      className="px-2 py-1 text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
                    >
                      <ZoomOut className="h-3.5 w-3.5" />
                    </button>
                  </TechTooltip>
                  <span className="min-w-[42px] text-center font-mono-tech text-[11px] text-[var(--rl-ink)]">
                    {Math.round(zoom * 100)}%
                  </span>
                  <TechTooltip compact label="局部放大">
                    <button
                      type="button"
                      onClick={() => {
                        zoomCooldownUntilRef.current = Date.now() + 450;
                        setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(1))));
                      }}
                      className="px-2 py-1 text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
                    >
                      <ZoomIn className="h-3.5 w-3.5" />
                    </button>
                  </TechTooltip>
                  {zoom > 1 && (
                    <TechTooltip compact label="复位缩放与位置">
                      <button
                        type="button"
                        onClick={() => {
                          zoomCooldownUntilRef.current = Date.now() + 450;
                          panLiveRef.current = { x: 0, y: 0 };
                          setZoom(1);
                          setPan({ x: 0, y: 0 });
                        }}
                        className="border-l border-[var(--rl-line)] px-2 py-1 text-[var(--rl-muted)] hover:text-[var(--rl-accent)]"
                      >
                        <RotateCcw className="h-3 w-3" />
                      </button>
                    </TechTooltip>
                  )}
                </div>

                <div className="flex items-center border border-[var(--rl-line)] bg-[var(--rl-field)]">
                  {(
                    [
                      ["pan", "浏览/拖拽", Move, "text-[var(--rl-ink)]", "1"],
                      ["red", "红笔标注", PenTool, "text-[var(--rl-danger)]", "2"],
                      ["blue", "蓝笔标注", PenTool, "text-[var(--rl-info)]", "3"],
                      ["highlight", "荧光高亮", Highlighter, "text-[var(--rl-warn)]", "4"],
                      ["eraser", "橡皮擦", Eraser, "text-[var(--rl-muted)]", "5"],
                    ] as const
                  ).map(([toolKey, tip, Icon, clr, keyHint]) => (
                    <TechTooltip key={toolKey} compact label={tip} shortcut={keyHint}>
                      <button
                        type="button"
                        onClick={() => setAnnotTool(toolKey)}
                        className={`px-2 py-1 transition-colors ${
                          annotTool === toolKey ? "bg-[var(--rl-accent-soft)]" : "hover:bg-[var(--rl-surface-soft)]"
                        } ${clr}`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </button>
                    </TechTooltip>
                  ))}
                  <div className="flex items-center gap-0.5 border-l border-[var(--rl-line)] px-1">
                    {(
                      [
                        ["sm", "细", 4],
                        ["md", "中", 7],
                        ["lg", "粗", 10],
                      ] as const
                    ).map(([szKey, szTip, dotPx]) => (
                      <TechTooltip key={szKey} compact label={szTip}>
                        <button
                          type="button"
                          onClick={() => setAnnotSize(szKey)}
                          className={`flex h-6 w-6 items-center justify-center transition-colors ${
                            annotSize === szKey
                              ? "bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]"
                              : "text-[var(--rl-muted)] hover:bg-[var(--rl-surface-soft)] hover:text-[var(--rl-ink)]"
                          }`}
                        >
                          <span className="rounded-full bg-current" style={{ width: dotPx, height: dotPx }} />
                        </button>
                      </TechTooltip>
                    ))}
                  </div>
                  {canUndo && (
                    <TechTooltip compact label="撤销上一笔" shortcut="Ctrl+Z">
                      <button
                        type="button"
                        onClick={handleUndoAnnotation}
                        className="border-l border-[var(--rl-line)] px-2 py-1 text-[var(--rl-ink-2)] hover:text-[var(--rl-accent)]"
                      >
                        <Undo2 className="h-3.5 w-3.5" />
                      </button>
                    </TechTooltip>
                  )}
                  {annotations[sessionDetail.slides[lightboxIndex].slide_id] && (
                    <TechTooltip compact label="清空本页批注">
                      <button
                        type="button"
                        onClick={() => {
                          pushUndoSnapshot();
                          const c = annotCanvasRef.current;
                          c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
                          void persistAnnotationCanvas(sessionDetail.slides[lightboxIndex].slide_id, true);
                        }}
                        className="border-l border-[var(--rl-line)] px-2 py-1 text-[var(--rl-danger)] hover:bg-[var(--rl-danger-soft)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </TechTooltip>
                  )}
                </div>

                {annotError && (
                  <span className="border border-[var(--rl-danger-line)] bg-[var(--rl-danger-soft)] px-2 py-0.5 font-mono-tech text-[10px] text-[var(--rl-danger)]">
                    FAULT // {annotError}
                  </span>
                )}

                <TechTooltip compact label="四方联动定位对应播放时刻">
                  <button
                    type="button"
                    onClick={() => onSelectSlide(lightboxIndex + 1)}
                    className="border border-[var(--rl-accent)]/60 bg-[var(--rl-accent-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--rl-accent)] transition-colors hover:bg-[var(--rl-accent)] hover:text-[var(--rl-signal-ink)]"
                  >
                    定位视频
                  </button>
                </TechTooltip>
                <button
                  type="button"
                  aria-label="关闭"
                  onClick={() => setLightboxIndex(null)}
                  className="flex h-7 w-7 items-center justify-center border border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)] hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div
              ref={lightboxViewportRef}
              onWheel={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const now = Date.now();
                if (e.ctrlKey || zoomLiveRef.current > 1) {
                  zoomCooldownUntilRef.current = now + 450;
                  const oldZ = zoomLiveRef.current;
                  const delta = e.deltaY < 0 ? 0.25 : -0.25;
                  const nextZ = Math.min(4, Math.max(1, Number((oldZ + delta).toFixed(2))));
                  if (nextZ === oldZ) return;
                  if (nextZ === 1) {
                    panLiveRef.current = { x: 0, y: 0 };
                    setPan({ x: 0, y: 0 });
                  } else if (lightboxViewportRef.current) {
                    const vpRect = lightboxViewportRef.current.getBoundingClientRect();
                    const dx = e.clientX - (vpRect.left + vpRect.width / 2);
                    const dy = e.clientY - (vpRect.top + vpRect.height / 2);
                    const scaleRatio = nextZ / oldZ;
                    const nx = dx - (dx - panLiveRef.current.x) * scaleRatio;
                    const ny = dy - (dy - panLiveRef.current.y) * scaleRatio;
                    panLiveRef.current = { x: nx, y: ny };
                    setPan({ x: nx, y: ny });
                  }
                  setZoom(nextZ);
                  return;
                }
                if (annotTool !== "pan") return;
                if (now < zoomCooldownUntilRef.current || now < wheelLockUntilRef.current) return;
                const dir = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
                if (Math.abs(dir) < 8) return;
                wheelLockUntilRef.current = now + 150;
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
                  origX: panLiveRef.current.x,
                  origY: panLiveRef.current.y,
                };
              }}
              onMouseMove={(e) => {
                if (!draggingPanRef.current) return;
                const dx = e.clientX - draggingPanRef.current.startX;
                const dy = e.clientY - draggingPanRef.current.startY;
                const nx = draggingPanRef.current.origX + dx;
                const ny = draggingPanRef.current.origY + dy;
                panLiveRef.current = { x: nx, y: ny };
                if (panBoxRef.current) {
                  panBoxRef.current.style.transform = `translate3d(${nx}px, ${ny}px, 0) scale(${zoom})`;
                }
              }}
              onMouseUp={() => {
                if (draggingPanRef.current) {
                  draggingPanRef.current = null;
                  setPan({ ...panLiveRef.current });
                }
              }}
              onMouseLeave={() => {
                if (draggingPanRef.current) {
                  draggingPanRef.current = null;
                  setPan({ ...panLiveRef.current });
                }
              }}
              className={`relative flex min-h-0 flex-1 select-none items-center justify-center overflow-hidden bg-[var(--rl-field)] p-2 ${
                annotTool === "pan" && zoom > 1 ? "cursor-grab active:cursor-grabbing" : ""
              }`}
            >
              <div
                ref={panBoxRef}
                style={{ transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`, transformOrigin: "center center" }}
                className="relative inline-block will-change-transform"
              >
                <img
                  draggable={false}
                  src={`${engineUrl}/api/slides/image?path=${encodeURIComponent(
                    (() => {
                      const cur = sessionDetail.slides[lightboxIndex];
                      const seenImgs = new Set<string>();
                      const displaySteps = (cur.steps || []).filter((st) => {
                        const key = st.image || "";
                        if (key && seenImgs.has(key)) return false;
                        if (key) seenImgs.add(key);
                        return true;
                      });
                      const rel =
                        activeStepIdx !== null && displaySteps[activeStepIdx]?.image
                          ? displaySteps[activeStepIdx].image
                          : cur.image;
                      return `${sessionDetail.session_dir}/slides/${rel}`;
                    })()
                  )}&v=${slideImgVer}`}
                  alt={sessionDetail.slides[lightboxIndex].slide_id}
                  onLoad={(e) => {
                    const el = e.currentTarget;
                    if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                      setCanvasSize((prev) =>
                        prev.w === el.naturalWidth && prev.h === el.naturalHeight
                          ? prev
                          : { w: el.naturalWidth, h: el.naturalHeight }
                      );
                    }
                  }}
                  className="max-h-[75vh] w-auto object-contain"
                />
                <canvas
                  ref={annotCanvasRef}
                  width={canvasSize.w}
                  height={canvasSize.h}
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
                    pushUndoSnapshot();
                    strokeSnapshotRef.current = ctx.getImageData(0, 0, canvas.width, canvas.height);
                    strokePointsRef.current = [{ x, y }];
                    drawingRef.current = true;
                    drawSmoothStroke(ctx, strokePointsRef.current, annotTool, annotSize);
                  }}
                  onMouseMove={(e) => {
                    if (!drawingRef.current || annotTool === "pan") return;
                    const canvas = annotCanvasRef.current;
                    if (!canvas) return;
                    const rect = canvas.getBoundingClientRect();
                    const x = ((e.clientX - rect.left) / rect.width) * canvas.width;
                    const y = ((e.clientY - rect.top) / rect.height) * canvas.height;
                    const ctx = canvas.getContext("2d");
                    if (!ctx || !strokeSnapshotRef.current) return;
                    strokePointsRef.current.push({ x, y });
                    ctx.putImageData(strokeSnapshotRef.current, 0, 0);
                    drawSmoothStroke(ctx, strokePointsRef.current, annotTool, annotSize);
                  }}
                  onMouseUp={() => {
                    if (!drawingRef.current) return;
                    drawingRef.current = false;
                    strokeSnapshotRef.current = null;
                    strokePointsRef.current = [];
                    void persistAnnotationCanvas(sessionDetail.slides[lightboxIndex].slide_id);
                  }}
                  onMouseLeave={() => {
                    if (!drawingRef.current) return;
                    drawingRef.current = false;
                    strokeSnapshotRef.current = null;
                    strokePointsRef.current = [];
                    void persistAnnotationCanvas(sessionDetail.slides[lightboxIndex].slide_id);
                  }}
                  className={`absolute inset-0 h-full w-full ${
                    activeStepIdx !== null
                      ? "pointer-events-none opacity-0"
                      : annotTool === "pan"
                        ? "pointer-events-none"
                        : "cursor-crosshair"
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
            {favorites[sessionDetail.slides[lightboxIndex].slide_id] && (
              <div className="mt-2.5 flex items-center gap-2 border-t border-[var(--rl-line)] pt-2">
                <Star className="h-3.5 w-3.5 shrink-0 fill-current text-[var(--rl-accent)]" />
                <span className="shrink-0 font-mono-tech text-[10px] font-bold text-[var(--rl-accent)]">
                  NOTE // 收藏备注
                </span>
                <input
                  type="text"
                  value={favNoteDraft}
                  onChange={(e) => setFavNoteDraft(e.target.value)}
                  onBlur={() => {
                    const sid = sessionDetail.slides[lightboxIndex]?.slide_id;
                    if (sid) onToggleFavorite(sid, true, favNoteDraft.trim());
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.currentTarget.blur();
                    }
                  }}
                  placeholder="记一句重点提示（如：期末必背图、推导常考），回车或失焦自动保存"
                  className="h-7 min-w-0 flex-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 text-[11px] text-[var(--rl-ink)] outline-none focus:border-[var(--rl-accent)]"
                />
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};
